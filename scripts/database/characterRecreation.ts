import { randomUUID } from "node:crypto";

import { and, eq, inArray, sql } from "drizzle-orm";

import type { AppDatabase, DatabaseSession } from "../../server/infrastructure/db/client";
import {
  lifeInstances,
  simulationCharacterBodyConditions,
  simulationCharacterBodyParts,
  simulationCharacterControls,
  simulationCharacterSpatialStates,
  simulationCharacters,
  simulationMovementPaths,
  simulationRunningActions,
  worldEntities,
  worldEntityCharacterBindings,
  worldEntityLocations,
} from "../../server/infrastructure/db/schema";
import { deriveBirthAtFromStartingAge } from "../../server/application/development/developerLifeService";
import { generateCharacterFoundation } from "../../server/modules/simulation/characters/generation/characterFoundationGenerator";
import { generateFoundationOdorSources } from "../../server/modules/simulation/characters/generation/foundationOdorGenerator";
import { CharacterRepository } from "../../server/modules/simulation/characters/repositories/characterRepository";
import { CharacterStateRepository } from "../../server/modules/simulation/characters/repositories/characterStateRepository";
import { CharacterFacetRepository } from "../../server/modules/simulation/characters/repositories/characterFacetRepository";
import { normalizeFacingDegrees, validateCharacterPlacements } from "../../server/modules/simulation/characters/spatialRules";
import { WorldEntityRepository } from "../../server/modules/simulation/entities/repositories/worldEntityRepository";
import { createStandardBodyState } from "../../server/modules/simulation/health/bodyState";
import { OdorSourceRepository } from "../../server/modules/simulation/perception/repositories/odorSourceRepository";
import { WorldClockRepository } from "../../server/modules/simulation/time/repositories/worldClockRepository";
import { projectNavigation } from "../../server/modules/simulation/world/navigationProjection";
import { RoomRepository } from "../../server/modules/simulation/world/repositories/roomRepository";
import { RoomSceneRepository } from "../../server/modules/simulation/world/repositories/roomSceneRepository";

export type CharacterRecreationSpec = {
  expectedCharacterId: string;
  controlMode: "player_direct" | "autonomous";
  name: string;
  sexAtBirth: "female" | "male";
  startingAgeYears: number;
  generationSeed: string;
};

export type CharacterRecreationInspection = {
  lifeId: string;
  protagonistCharacterId: string | null;
  worldTime: string;
  roomId: string;
  activeActionIds: string[];
  characters: Array<{
    id: string;
    name: string;
    controlMode: "player_direct" | "autonomous";
    roomId: string;
    subjectEntityId: string;
    attachedEntityIds: string[];
  }>;
};

export type CharacterRecreationReceipt = {
  lifeId: string;
  appliedAt: string;
  oldCharacterIds: string[];
  oldSubjectEntityIds: string[];
  newCharacters: Array<{
    id: string;
    name: string;
    controlMode: "player_direct" | "autonomous";
    sexAtBirth: "female" | "male";
    startingAgeYears: number;
    generationSeed: string;
    generatorVersion: string;
    subjectEntityId: string;
    bodyPartCount: number;
    skillCount: number;
    componentCount: number;
    markerCount: number;
    bodyMeasurements: {
      lengthMm: number | null;
      widthMm: number | null;
      thicknessMm: number | null;
      weightGrams: number | null;
    };
  }>;
  reparentedEntityIds: string[];
};

const sorted = (values: readonly string[]) => [...values].sort((left, right) => left.localeCompare(right));

const assertSpecs = (specs: readonly CharacterRecreationSpec[]) => {
  if (specs.length !== 2) throw new Error("角色重建必须且只能提供两名角色");
  if (new Set(specs.map((entry) => entry.expectedCharacterId)).size !== 2) {
    throw new Error("角色重建的旧角色 ID 不能重复");
  }
  if (specs.filter((entry) => entry.controlMode === "player_direct").length !== 1
    || specs.filter((entry) => entry.controlMode === "autonomous").length !== 1) {
    throw new Error("角色重建必须包含一名玩家控制角色和一名自主角色");
  }
  if (specs[0]?.controlMode !== "player_direct" || specs[1]?.controlMode !== "autonomous") {
    throw new Error("角色重建规格必须按玩家角色、自主角色排序，以固定出生点和穿戴物归属");
  }
};

export const inspectCharacterRecreation = async (
  database: AppDatabase,
  lifeId: string,
  specs: readonly CharacterRecreationSpec[],
): Promise<CharacterRecreationInspection> => {
  assertSpecs(specs);
  const [life] = await database.select({
    id: lifeInstances.id,
    protagonistCharacterId: lifeInstances.protagonistCharacterId,
  }).from(lifeInstances).where(eq(lifeInstances.id, lifeId)).limit(1);
  if (!life) throw new Error(`人生 ${lifeId} 不存在`);

  const rows = await database.select({
    id: simulationCharacters.id,
    name: simulationCharacters.name,
    controlMode: simulationCharacterControls.controlMode,
    spatialRoomId: simulationCharacterSpatialStates.roomId,
    subjectEntityId: worldEntityCharacterBindings.entityId,
  }).from(simulationCharacters)
    .innerJoin(
      simulationCharacterControls,
      eq(simulationCharacterControls.characterId, simulationCharacters.id),
    )
    .innerJoin(
      simulationCharacterSpatialStates,
      eq(simulationCharacterSpatialStates.characterId, simulationCharacters.id),
    )
    .leftJoin(
      worldEntityCharacterBindings,
      eq(worldEntityCharacterBindings.characterId, simulationCharacters.id),
    )
    .where(eq(simulationCharacters.lifeId, lifeId));

  if (rows.length !== 2) throw new Error(`人生必须恰有两名旧角色，实际为 ${rows.length} 名`);
  const actualIds = sorted(rows.map((row) => row.id));
  const expectedIds = sorted(specs.map((entry) => entry.expectedCharacterId));
  if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) {
    throw new Error(`旧角色集合已经漂移：实际 ${actualIds.join("、")}，预期 ${expectedIds.join("、")}`);
  }

  const roomIds = new Set<string>();
  const characters: CharacterRecreationInspection["characters"] = [];
  for (const spec of specs) {
    const row = rows.find((entry) => entry.id === spec.expectedCharacterId);
    if (!row) throw new Error(`缺少旧角色 ${spec.expectedCharacterId}`);
    if (row.name !== spec.name || row.controlMode !== spec.controlMode) {
      throw new Error(`旧角色 ${spec.expectedCharacterId} 的姓名或控制关系已经漂移`);
    }
    if (!row.subjectEntityId) throw new Error(`旧角色 ${spec.expectedCharacterId} 缺少世界实体主体`);
    roomIds.add(row.spatialRoomId);
    const childRows = await database.select({ entityId: worldEntityLocations.entityId })
      .from(worldEntityLocations)
      .where(eq(worldEntityLocations.parentEntityId, row.subjectEntityId));
    characters.push({
      id: row.id,
      name: row.name,
      controlMode: row.controlMode as "player_direct" | "autonomous",
      roomId: row.spatialRoomId,
      subjectEntityId: row.subjectEntityId,
      attachedEntityIds: sorted(childRows.map((entry) => entry.entityId)),
    });
  }
  if (roomIds.size !== 1) throw new Error("两名旧角色不在同一房间，拒绝按双角色出生点重建");
  const roomId = [...roomIds][0]!;
  const clock = await new WorldClockRepository(database).findByLifeId(lifeId);
  if (!clock) throw new Error("当前人生缺少世界时钟");
  const activeActions = await database.select({ id: simulationRunningActions.id })
    .from(simulationRunningActions)
    .where(and(
      eq(simulationRunningActions.lifeId, lifeId),
      inArray(simulationRunningActions.status, ["planned", "running"]),
    ));
  const playerSpec = specs.find((entry) => entry.controlMode === "player_direct")!;
  if (life.protagonistCharacterId !== playerSpec.expectedCharacterId) {
    throw new Error("当前人生主角不是预期的旧玩家角色，拒绝替换");
  }
  return {
    lifeId,
    protagonistCharacterId: life.protagonistCharacterId,
    worldTime: clock.worldTime,
    roomId,
    activeActionIds: activeActions.map((entry) => entry.id),
    characters,
  };
};

export const recreateCharactersInLife = async (
  database: AppDatabase,
  lifeId: string,
  specs: readonly CharacterRecreationSpec[],
): Promise<CharacterRecreationReceipt> => {
  const inspection = await inspectCharacterRecreation(database, lifeId, specs);
  if (inspection.activeActionIds.length > 0) {
    throw new Error(`仍有 ${inspection.activeActionIds.length} 个运行中行动，必须先正常停止模拟再重建角色`);
  }

  const room = await new RoomRepository(database).findFirstInLife(lifeId);
  if (!room || room.id !== inspection.roomId) throw new Error("当前角色房间与人生正式房间不一致");
  const scene = await new RoomSceneRepository(database).findByRoomId(room.id);
  if (!scene) throw new Error("当前房间缺少正式场景定义");
  const projection = projectNavigation(room, scene);
  const foundations = specs.map((spec) => generateCharacterFoundation({
    creationMode: "random_generated",
    controlMode: spec.controlMode,
    generationSeed: spec.generationSeed,
    name: spec.name,
    sexAtBirth: spec.sexAtBirth,
    startingAgeYears: spec.startingAgeYears,
    anchorDomainKeys: [],
    forcedComponentKeys: [],
  }));
  const newCharacterIds = specs.map(() => randomUUID());
  const placements = specs.map((spec, index) => {
    const spawnKey = spec.controlMode === "player_direct" ? "player" : "autonomous_character";
    const spawn = scene.spawnPoints.find((entry) => entry.key === spawnKey);
    if (!spawn) throw new Error(`当前场景缺少 ${spawnKey} 出生点`);
    return {
      characterId: newCharacterIds[index]!,
      xMeters: spawn.position.xMeters,
      yMeters: spawn.position.yMeters,
      facingDegrees: normalizeFacingDegrees(spawn.facingDegrees),
      occupancyRadiusMeters: foundations[index]!.occupancyRadiusMeters,
    };
  });
  validateCharacterPlacements(projection, placements);
  const appliedAt = new Date().toISOString();

  return database.transaction(async (transaction) => {
    const session = transaction as unknown as DatabaseSession;
    const characterRepository = new CharacterRepository(session);
    const stateRepository = new CharacterStateRepository(session);
    const facetRepository = new CharacterFacetRepository(session);
    const entityRepository = new WorldEntityRepository(session);
    const odorRepository = new OdorSourceRepository(session);

    for (const [index, foundation] of foundations.entries()) {
      const characterId = newCharacterIds[index]!;
      const placement = placements[index]!;
      await characterRepository.createCharacter({
        id: characterId,
        lifeId,
        name: foundation.name,
        sexAtBirth: foundation.sexAtBirth,
        birthAt: deriveBirthAtFromStartingAge(inspection.worldTime, foundation.startingAgeYears),
        creationMode: foundation.creationMode,
        generatorVersion: foundation.generatorVersion,
        generationSeed: foundation.generationSeed,
      });
      const bodyState = createStandardBodyState({ characterId, body: foundation.body, now: inspection.worldTime });
      await stateRepository.create({
        characterId,
        lifeId,
        roomId: inspection.roomId,
        controlMode: foundation.controlMode,
        expressionNotes: foundation.expressionNotes,
        appearance: foundation.appearance,
        xMeters: placement.xMeters,
        yMeters: placement.yMeters,
        facingDegrees: placement.facingDegrees,
        occupancyRadiusMeters: placement.occupancyRadiusMeters,
        senses: foundation.senses,
        skills: foundation.skills,
        tendencies: foundation.decisionTendencies,
        tendencySourceVersion: foundation.generatorVersion,
        ...bodyState,
      });
      await facetRepository.materialize({
        characterId,
        facetKey: "appearance.base",
        payload: {
          componentKeys: foundation.appearance.componentInstances.map((entry) => entry.componentKey),
          markerIds: foundation.appearance.markers.map((entry) => entry.markerId),
        },
        generatorVersion: foundation.generatorVersion,
        subSeed: `${foundation.generationSeed}|appearance.base`,
        basisComponentKeys: [],
        basisDomainKeys: [],
        materializedBy: "simulation",
        materializedAtWorldTime: inspection.worldTime,
      });
    }

    await entityRepository.createCharacterSubjectsAndSmallItems(lifeId, inspection.roomId, newCharacterIds);
    const newSubjectIds: string[] = [];
    for (const characterId of newCharacterIds) {
      const subjectId = await entityRepository.findCharacterSubjectEntityId(characterId);
      if (!subjectId) throw new Error(`新角色 ${characterId} 没有创建世界实体主体`);
      newSubjectIds.push(subjectId);
    }

    const reparentedEntityIds: string[] = [];
    for (const [index, oldCharacter] of inspection.characters.entries()) {
      const attached = oldCharacter.attachedEntityIds;
      if (attached.length === 0) continue;
      await transaction.update(worldEntityLocations).set({
        parentEntityId: newSubjectIds[index]!,
        locationVersion: sql`${worldEntityLocations.locationVersion} + 1`,
        updatedAt: appliedAt,
      }).where(and(
        eq(worldEntityLocations.parentEntityId, oldCharacter.subjectEntityId),
        inArray(worldEntityLocations.entityId, attached),
      ));
      reparentedEntityIds.push(...attached);
    }

    const wornJacketEntityId = await entityRepository.findEntityIdByInstanceKey(lifeId, "worn_jacket");
    for (const [index, foundation] of foundations.entries()) {
      const hasWornJacket = foundation.controlMode === "player_direct" && Boolean(wornJacketEntityId);
      for (const source of generateFoundationOdorSources(
        foundation.appearance,
        foundation.generationSeed,
        { hasWornItem: hasWornJacket },
      )) {
        const sourceEntityId = source.sourceTarget === "worn_item"
          ? wornJacketEntityId
          : newSubjectIds[index]!;
        if (!sourceEntityId) throw new Error("新角色气味要求穿戴物，但当前世界没有对应实体");
        await odorRepository.createEntitySource({
          lifeId,
          roomId: inspection.roomId,
          sourceEntityId,
          odorKey: source.odorKey,
          initialIntensity: source.initialIntensity,
          appliedAtWorldTime: inspection.worldTime,
          decayPerWorldMinute: source.decayPerWorldMinute,
        });
      }
    }

    const oldCharacterIds = specs.map((entry) => entry.expectedCharacterId);
    const oldSubjectIds = inspection.characters.map((entry) => entry.subjectEntityId);
    await transaction.delete(worldEntities).where(inArray(worldEntities.id, oldSubjectIds));
    await transaction.delete(simulationRunningActions).where(inArray(simulationRunningActions.actorId, oldCharacterIds));
    await transaction.delete(simulationMovementPaths).where(inArray(simulationMovementPaths.actorId, oldCharacterIds));
    await transaction.delete(simulationCharacterBodyConditions)
      .where(inArray(simulationCharacterBodyConditions.characterId, oldCharacterIds));
    await transaction.update(simulationCharacterBodyParts).set({ parentPartId: null })
      .where(inArray(simulationCharacterBodyParts.characterId, oldCharacterIds));
    await transaction.delete(simulationCharacterBodyParts)
      .where(inArray(simulationCharacterBodyParts.characterId, oldCharacterIds));
    await transaction.delete(simulationCharacters).where(inArray(simulationCharacters.id, oldCharacterIds));

    const playerIndex = specs.findIndex((entry) => entry.controlMode === "player_direct");
    await transaction.update(lifeInstances).set({
      protagonistCharacterId: newCharacterIds[playerIndex]!,
      updatedAt: appliedAt,
    }).where(eq(lifeInstances.id, lifeId));

    const states = await stateRepository.findByCharacterIds(newCharacterIds);
    const oldRows = await transaction.select({ id: simulationCharacters.id }).from(simulationCharacters)
      .where(inArray(simulationCharacters.id, oldCharacterIds));
    const oldSubjects = await transaction.select({ id: worldEntities.id }).from(worldEntities)
      .where(inArray(worldEntities.id, oldSubjectIds));
    const orphanedAttachments = await transaction.select({ entityId: worldEntityLocations.entityId })
      .from(worldEntityLocations).where(inArray(worldEntityLocations.parentEntityId, oldSubjectIds));
    if (oldRows.length > 0 || oldSubjects.length > 0 || orphanedAttachments.length > 0) {
      throw new Error("旧角色删除后的事务内读回仍存在旧角色、旧主体或悬空随身物");
    }

    const newCharacters = foundations.map((foundation, index) => {
      const state = states.get(newCharacterIds[index]!);
      if (!state || state.profile.appearance?.version !== 2) {
        throw new Error(`新角色 ${newCharacterIds[index]} 的完整状态没有落库`);
      }
      const body = state.bodyParts.find((entry) => entry.definitionKey === "body");
      if (!body || [body.lengthMm, body.widthMm, body.thicknessMm, body.weightGrams].some((value) => value === null)) {
        throw new Error(`新角色 ${newCharacterIds[index]} 的身体总尺寸没有完整生成`);
      }
      return {
        id: newCharacterIds[index]!,
        name: foundation.name,
        controlMode: foundation.controlMode,
        sexAtBirth: foundation.sexAtBirth,
        startingAgeYears: foundation.startingAgeYears,
        generationSeed: foundation.generationSeed,
        generatorVersion: foundation.generatorVersion,
        subjectEntityId: newSubjectIds[index]!,
        bodyPartCount: state.bodyParts.length,
        skillCount: state.skills.length,
        componentCount: state.profile.appearance.componentInstances.length,
        markerCount: state.profile.appearance.markers.length,
        bodyMeasurements: {
          lengthMm: body.lengthMm,
          widthMm: body.widthMm,
          thicknessMm: body.thicknessMm,
          weightGrams: body.weightGrams,
        },
      };
    });

    return {
      lifeId,
      appliedAt,
      oldCharacterIds,
      oldSubjectEntityIds: oldSubjectIds,
      newCharacters,
      reparentedEntityIds: sorted(reparentedEntityIds),
    };
  });
};
