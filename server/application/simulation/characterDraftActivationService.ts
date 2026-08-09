import type { AppDatabase, DatabaseSession } from "../../infrastructure/db/client";
import type { CharacterSkeleton } from "../../../shared/contracts/character";
import { CharacterFacetRepository } from "../../modules/simulation/characters/repositories/characterFacetRepository";
import { CharacterGenerationRepository } from "../../modules/simulation/characters/repositories/characterGenerationRepository";
import { CharacterRepository } from "../../modules/simulation/characters/repositories/characterRepository";
import { CharacterSpatialRepository } from "../../modules/simulation/characters/repositories/characterSpatialRepository";
import { CharacterStateRepository } from "../../modules/simulation/characters/repositories/characterStateRepository";
import { deriveStartingAgeYears } from "../../modules/simulation/characters/generation/characterAge";
import { generateCharacterFoundation } from "../../modules/simulation/characters/generation/characterFoundationGenerator";
import { generateFoundationOdorSources } from "../../modules/simulation/characters/generation/foundationOdorGenerator";
import { normalizeFacingDegrees, validateCharacterPlacements } from "../../modules/simulation/characters/spatialRules";
import { createStandardBodyState } from "../../modules/simulation/health/bodyState";
import { WorldEntityRepository } from "../../modules/simulation/entities/repositories/worldEntityRepository";
import { OdorSourceRepository } from "../../modules/simulation/perception/repositories/odorSourceRepository";
import { RoomRepository } from "../../modules/simulation/world/repositories/roomRepository";
import { RoomSceneRepository } from "../../modules/simulation/world/repositories/roomSceneRepository";
import { applyRuntimeObjectStates } from "../../modules/simulation/world/runtimeScene";
import { projectNavigation } from "../../modules/simulation/world/navigationProjection";
import {
  SimulationRuntimeCoordinator,
  SimulationRuntimeError,
} from "../../modules/simulation/runtime/simulationRuntimeCoordinator";

export type ActivateCharacterDraftInput = {
  lifeId: string;
  characterId: string;
  xMeters: number;
  yMeters: number;
  facingDegrees: number;
};

/**
 * 人口池人物进入物理场景时才补齐身体、感官、基础技能与空间状态。
 * 创建命令和第一面继续沿用原底稿，激活不重写已经提交的分面。
 */
export class CharacterDraftActivationService {
  public constructor(
    private readonly database: AppDatabase,
    private readonly runtime: SimulationRuntimeCoordinator,
  ) {}

  public async activate(input: ActivateCharacterDraftInput): Promise<{
    character: CharacterSkeleton;
    created: boolean;
  }> {
    const character = await new CharacterRepository(this.database).findByIdInLife(input.characterId, input.lifeId);
    if (!character || character.creationMode !== "random_generated" || !character.generationSeed) {
      throw new SimulationRuntimeError("not_found", "没有找到可激活的人口池人物");
    }
    const generationSeed = character.generationSeed;
    const anchor = await new CharacterGenerationRepository(this.database).findAnchor(input.characterId);
    if (!anchor) throw new SimulationRuntimeError("conflict", "人物缺少最小底稿创建锚点");
    const existingSpatial = await new CharacterSpatialRepository(this.database).findByCharacterId(input.characterId);
    if (anchor.foundationState === "active") {
      if (!existingSpatial) throw new SimulationRuntimeError("conflict", "人物已标记激活但缺少空间状态");
      await this.runtime.registerPersistedCharacterSpatialState(input.lifeId, existingSpatial);
      return { character, created: false };
    }

    const room = await new RoomRepository(this.database).findFirstInLife(input.lifeId);
    const scene = room ? await new RoomSceneRepository(this.database).findByRoomId(room.id) : null;
    if (!room || !scene) throw new SimulationRuntimeError("not_found", "人生缺少可供人物进入的物理场景");
    const runtimeSnapshot = await this.runtime.getActiveSnapshot(input.lifeId);
    const foundation = generateCharacterFoundation({
      creationMode: "random_generated",
      controlMode: "autonomous",
      generationSeed,
      name: character.name,
      sexAtBirth: character.sexAtBirth,
      startingAgeYears: deriveStartingAgeYears(character.birthAt, runtimeSnapshot.clock.worldTime),
      anchorDomainKeys: anchor.commandConstraints.anchorDomainKeys,
      forcedComponentKeys: [],
    });
    const facingDegrees = normalizeFacingDegrees(input.facingDegrees);
    try {
      validateCharacterPlacements(
        projectNavigation(room, applyRuntimeObjectStates(scene, runtimeSnapshot.objectStates)),
        [
          ...runtimeSnapshot.spatialStates.map((state) => ({
            characterId: state.characterId,
            xMeters: state.xMeters,
            yMeters: state.yMeters,
            occupancyRadiusMeters: state.occupancyRadiusMeters,
          })),
          {
            characterId: character.id,
            xMeters: input.xMeters,
            yMeters: input.yMeters,
            occupancyRadiusMeters: foundation.occupancyRadiusMeters,
          },
        ],
      );
    } catch (error) {
      throw new SimulationRuntimeError(
        "conflict",
        error instanceof Error ? error.message : "选定位置不能放置人物",
      );
    }

    const created = await this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      const claim = await new CharacterGenerationRepository(session).claimActivation(character.id);
      if (!claim.claimed) return false;
      const bodyState = createStandardBodyState({
        characterId: character.id,
        body: foundation.body,
        now: runtimeSnapshot.clock.worldTime,
      });
      await new CharacterStateRepository(session).create({
        characterId: character.id,
        lifeId: input.lifeId,
        roomId: room.id,
        controlMode: "autonomous",
        expressionNotes: "",
        appearance: foundation.appearance,
        xMeters: input.xMeters,
        yMeters: input.yMeters,
        facingDegrees,
        occupancyRadiusMeters: foundation.occupancyRadiusMeters,
        senses: foundation.senses,
        skills: foundation.skills,
        tendencies: foundation.decisionTendencies,
        tendencySourceVersion: foundation.generatorVersion,
        ...bodyState,
      });
      await new CharacterFacetRepository(session).materialize({
        characterId: character.id,
        facetKey: "appearance.base",
        payload: {
          componentKeys: foundation.appearance.componentInstances.map((entry) => entry.componentKey),
          markerIds: foundation.appearance.markers.map((entry) => entry.markerId),
        },
        generatorVersion: foundation.generatorVersion,
        subSeed: `${generationSeed}|appearance.base`,
        basisComponentKeys: [],
        basisDomainKeys: [],
        materializedBy: "simulation",
        materializedAtWorldTime: runtimeSnapshot.clock.worldTime,
      });
      const worldEntities = new WorldEntityRepository(session);
      await worldEntities.createCharacterSubjects(input.lifeId, [character.id]);
      const subjectEntityId = await worldEntities.findCharacterSubjectEntityId(character.id);
      if (!subjectEntityId) throw new Error("人口池人物激活后缺少世界实体主体");
      const odors = generateFoundationOdorSources(foundation.appearance, generationSeed, { hasWornItem: false });
      const odorRepository = new OdorSourceRepository(session);
      for (const odor of odors) {
        await odorRepository.createEntitySource({
          lifeId: input.lifeId,
          roomId: room.id,
          sourceEntityId: subjectEntityId,
          odorKey: odor.odorKey,
          initialIntensity: odor.initialIntensity,
          appliedAtWorldTime: runtimeSnapshot.clock.worldTime,
          decayPerWorldMinute: odor.decayPerWorldMinute,
        });
      }
      return true;
    });
    const spatial = await new CharacterSpatialRepository(this.database).findByCharacterId(character.id);
    if (!spatial) throw new Error("人口池人物激活后无法读回空间状态");
    await this.runtime.registerPersistedCharacterSpatialState(input.lifeId, spatial);
    return { character, created };
  }
}
