import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  BootstrapDevelopmentLifeRequestSchema,
  DevelopmentLifeSnapshotSchema,
  type BootstrapDevelopmentLifeRequest,
  type DevelopmentIdentity,
  type DevelopmentLifeSnapshot,
} from "../../../shared/contracts/life";
import {
  CharacterCatalogsSchema,
  UpdateCharacterAppearanceRequestSchema,
  type CharacterCreationInput,
  type CharacterSkeleton,
  type DeveloperCharacterInput,
  type UpdateCharacterAppearanceRequest,
} from "../../../shared/contracts/character";
import type { AppDatabase, DatabaseSession } from "../../infrastructure/db/client";
import type { CharacterStoredAppearance } from "../../../shared/contracts/observable";
import { DeveloperIdentityRepository } from "../../modules/identity-access/repositories/developerIdentityRepository";
import { LifeRepository } from "../../modules/life/repositories/lifeRepository";
import { CharacterRepository } from "../../modules/simulation/characters/repositories/characterRepository";
import { CharacterStateRepository } from "../../modules/simulation/characters/repositories/characterStateRepository";
import { CharacterFacetRepository } from "../../modules/simulation/characters/repositories/characterFacetRepository";
import { CharacterGenerationRepository } from "../../modules/simulation/characters/repositories/characterGenerationRepository";
import {
  generateCharacterFoundation,
  type GeneratedCharacterFoundation,
} from "../../modules/simulation/characters/generation/characterFoundationGenerator";
import { deriveBirthAtFromStartingAge } from "../../modules/simulation/characters/generation/characterAge";
import { CHARACTER_GENERATION_COMPONENTS } from "../../modules/simulation/characters/generation/componentCatalog";
import { generateFoundationOdorSources } from "../../modules/simulation/characters/generation/foundationOdorGenerator";
import { normalizeFacingDegrees, validateCharacterPlacements } from "../../modules/simulation/characters/spatialRules";
import { SKILL_DEFINITIONS, SkillKeySchema } from "../../modules/simulation/characters/skillCatalog";
import { BODY_PART_DEFINITIONS, BodyPartKeySchema } from "../../modules/simulation/health/bodyPartCatalog";
import { createStandardBodyState } from "../../modules/simulation/health/bodyState";
import { DecisionTendencyKeySchema } from "../../modules/simulation/personality/contracts";
import { WorldClockRepository } from "../../modules/simulation/time/repositories/worldClockRepository";
import { FIRST_ROOM_SCENE_DEFINITION } from "../../modules/simulation/world/firstRoomScene";
import { generateRoom } from "../../modules/simulation/world/generateRoom";
import { projectNavigation } from "../../modules/simulation/world/navigationProjection";
import { RoomRepository } from "../../modules/simulation/world/repositories/roomRepository";
import { RoomSceneRepository } from "../../modules/simulation/world/repositories/roomSceneRepository";
import { WorldEntityRepository } from "../../modules/simulation/entities/repositories/worldEntityRepository";
import { OdorSourceRepository } from "../../modules/simulation/perception/repositories/odorSourceRepository";
import { applyRuntimeObjectStates } from "../../modules/simulation/world/runtimeScene";
import {
  SimulationRuntimeCoordinator,
  SimulationRuntimeError,
} from "../../modules/simulation/runtime/simulationRuntimeCoordinator";

export type DeveloperIdentityConfiguration = {
  userId: string;
  displayName: string;
  kind?: "developer" | "player";
};

export { deriveBirthAtFromStartingAge } from "../../modules/simulation/characters/generation/characterAge";

const validateExactKeys = <T extends string>(actual: T[], expected: readonly T[], label: string) => {
  const unique = new Set(actual);
  if (unique.size !== actual.length || expected.some((key) => !unique.has(key)) || actual.length !== expected.length) {
    throw new z.ZodError([
      {
        code: "custom",
        path: ["characters"],
        message: `${label}必须完整且不能重复：需要 ${expected.length} 项`,
      },
    ]);
  }
};

const validateCharacterInput = (character: DeveloperCharacterInput) => {
  const skillKeys = character.skills.map((skill) => SkillKeySchema.parse(skill.skillKey));
  validateExactKeys(skillKeys, SKILL_DEFINITIONS.map((definition) => definition.key), "技能记录");
  const tendencyKeys = character.decisionTendencies.map((item) => DecisionTendencyKeySchema.parse(item.key));
  validateExactKeys(tendencyKeys, DecisionTendencyKeySchema.options, "决策倾向");
  for (const override of character.body.measurementOverrides) BodyPartKeySchema.parse(override.definitionKey);
  for (const condition of character.body.conditions) BodyPartKeySchema.parse(condition.definitionKey);
  const expectedBodyPlan = character.sexAtBirth === "female" ? "female_standard" : "male_standard";
  if (character.body.bodyPlanKey !== expectedBodyPlan) {
    throw new z.ZodError([
      { code: "custom", path: ["characters", "body", "bodyPlanKey"], message: "身体方案必须与出生性别对应" },
    ]);
  }
};

type PreparedCharacterInput = Omit<
  GeneratedCharacterFoundation,
  "appearance" | "creationMode" | "generatorVersion" | "generationSeed"
> & {
  appearance: CharacterStoredAppearance;
  creationMode: "developer_defined" | "random_generated";
  generatorVersion: string | null;
  generationSeed: string | null;
};

const prepareCharacterInput = (character: CharacterCreationInput): PreparedCharacterInput => {
  if (character.creationMode === "random_generated") return generateCharacterFoundation(character);
  validateCharacterInput(character);
  return {
    ...character,
    appearance: { ...character.appearance, version: 1 },
    generatorVersion: null,
    generationSeed: null,
  };
};

const persistCharacterRecords = async (
  session: DatabaseSession,
  input: {
    lifeId: string;
    roomId: string;
    characterId: string;
    worldTime: string;
    character: PreparedCharacterInput;
    xMeters: number;
    yMeters: number;
    facingDegrees: number;
  },
): Promise<CharacterSkeleton> => {
  const characterRepository = new CharacterRepository(session);
  const characterStateRepository = new CharacterStateRepository(session);
  const characterFacetRepository = new CharacterFacetRepository(session);
  const identity = await characterRepository.createCharacter({
    id: input.characterId,
    lifeId: input.lifeId,
    name: input.character.name,
    sexAtBirth: input.character.sexAtBirth,
    birthAt: deriveBirthAtFromStartingAge(input.worldTime, input.character.startingAgeYears),
    creationMode: input.character.creationMode,
    generatorVersion: input.character.generatorVersion,
    generationSeed: input.character.generationSeed,
  });
  const bodyState = createStandardBodyState({
    characterId: input.characterId,
    body: input.character.body,
    now: input.worldTime,
  });
  await characterStateRepository.create({
    characterId: input.characterId,
    lifeId: input.lifeId,
    roomId: input.roomId,
    controlMode: input.character.controlMode,
    expressionNotes: input.character.expressionNotes,
    appearance: input.character.appearance,
    xMeters: input.xMeters,
    yMeters: input.yMeters,
    facingDegrees: normalizeFacingDegrees(input.facingDegrees),
    occupancyRadiusMeters: input.character.occupancyRadiusMeters,
    senses: input.character.senses,
    skills: input.character.skills,
    tendencies: input.character.decisionTendencies,
    tendencySourceVersion: input.character.creationMode === "random_generated"
      ? input.character.generatorVersion ?? "generated-character-v1"
      : "developer-defined-v1",
    ...bodyState,
  });
  if (input.character.creationMode === "random_generated" && input.character.appearance.version === 2) {
    await new CharacterGenerationRepository(session).createActiveGeneralPopulationAnchor(input.characterId);
    await characterFacetRepository.materialize({
      characterId: input.characterId,
      facetKey: "appearance.base",
      payload: {
        componentKeys: input.character.appearance.componentInstances.map((entry) => entry.componentKey),
        markerIds: input.character.appearance.markers.map((entry) => entry.markerId),
      },
      generatorVersion: input.character.generatorVersion ?? "generated-character-v1",
      subSeed: `${input.character.generationSeed}|appearance.base`,
      basisComponentKeys: [],
      basisDomainKeys: [],
      materializedBy: "simulation",
      materializedAtWorldTime: input.worldTime,
    });
  }
  return identity;
};

const persistFoundationOdorSources = async (
  session: DatabaseSession,
  input: {
    lifeId: string;
    roomId: string;
    characterId: string;
    worldTime: string;
    character: PreparedCharacterInput;
    wornItemEntityId?: string | null;
  },
) => {
  if (input.character.creationMode !== "random_generated" || input.character.appearance.version !== 2) return;
  const worldEntityRepository = new WorldEntityRepository(session);
  const subjectEntityId = await worldEntityRepository.findCharacterSubjectEntityId(input.characterId);
  if (!subjectEntityId) throw new Error(`生成角色 ${input.characterId} 后缺少世界实体主体`);
  const odorSources = generateFoundationOdorSources(
    input.character.appearance,
    input.character.generationSeed!,
    { hasWornItem: Boolean(input.wornItemEntityId) },
  );
  const odorSourceRepository = new OdorSourceRepository(session);
  for (const odorSource of odorSources) {
    const sourceEntityId = odorSource.sourceTarget === "worn_item"
      ? input.wornItemEntityId
      : subjectEntityId;
    if (!sourceEntityId) throw new Error("气味来源要求穿戴物，但当前角色没有对应实体");
    await odorSourceRepository.createEntitySource({
      lifeId: input.lifeId,
      roomId: input.roomId,
      sourceEntityId,
      odorKey: odorSource.odorKey,
      initialIntensity: odorSource.initialIntensity,
      appliedAtWorldTime: input.worldTime,
      decayPerWorldMinute: odorSource.decayPerWorldMinute,
    });
  }
};

export class DeveloperLifeService {
  public constructor(
    private readonly database: AppDatabase,
    private readonly runtime: SimulationRuntimeCoordinator,
    private readonly identityConfiguration: DeveloperIdentityConfiguration,
  ) {}

  public async ensureIdentity(): Promise<DevelopmentIdentity> {
    return new DeveloperIdentityRepository(this.database).upsert({
      id: this.identityConfiguration.userId,
      displayName: this.identityConfiguration.displayName,
      ...(this.identityConfiguration.kind ? { kind: this.identityConfiguration.kind } : {}),
    });
  }

  public async ownsLife(lifeId: string): Promise<boolean> {
    const identity = await new DeveloperIdentityRepository(this.database).findById(this.identityConfiguration.userId);
    if (!identity) return false;
    return (await new LifeRepository(this.database).findOwnedById(lifeId, identity.id)) !== null;
  }

  public getCharacterCatalogs() {
    return CharacterCatalogsSchema.parse({
      skills: SKILL_DEFINITIONS,
      bodyParts: BODY_PART_DEFINITIONS,
      appearanceComponents: CHARACTER_GENERATION_COMPONENTS.map(({ key, displayName, family, version, status }) => ({
        key, displayName, family, version, status,
      })),
      decisionTendencyKeys: DecisionTendencyKeySchema.options,
    });
  }

  public async listLives() {
    const identity = await this.ensureIdentity();
    return new LifeRepository(this.database).findAllOwned(identity.id);
  }

  public async bootstrap(request: BootstrapDevelopmentLifeRequest): Promise<DevelopmentLifeSnapshot> {
    const parsed = BootstrapDevelopmentLifeRequestSchema.parse(request);
    const preparedCharacters = parsed.characters.map(prepareCharacterInput);
    const lifeId = randomUUID();
    const roomId = randomUUID();
    const characterIds = [randomUUID(), randomUUID()] as const;
    const now = new Date().toISOString();
    const generatedRoom = generateRoom({
      id: roomId,
      templateKey: "basic_room",
      parameters: { sizeLevel: 1, regularity: 100, complexity: 0, luxury: 20 },
      seed: "first-room-v1",
    });
    const scene = { roomId, ...FIRST_ROOM_SCENE_DEFINITION };
    const projection = projectNavigation(generatedRoom.room, scene);
    const spawnPoints = [
      FIRST_ROOM_SCENE_DEFINITION.spawnPoints.find((point) => point.key === "player"),
      FIRST_ROOM_SCENE_DEFINITION.spawnPoints.find((point) => point.key === "autonomous_character"),
    ];
    if (spawnPoints.some((point) => !point)) throw new Error("第一房间缺少人物出生点");
    const placements = preparedCharacters.map((character, index) => ({
      characterId: characterIds[index]!,
      xMeters: spawnPoints[index]!.position.xMeters,
      yMeters: spawnPoints[index]!.position.yMeters,
      occupancyRadiusMeters: character.occupancyRadiusMeters,
    }));
    validateCharacterPlacements(projection, placements);

    return this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      const identityRepository = new DeveloperIdentityRepository(session);
      const lifeRepository = new LifeRepository(session);
      const characterStateRepository = new CharacterStateRepository(session);
      const roomRepository = new RoomRepository(session);
      const roomSceneRepository = new RoomSceneRepository(session);
      const worldClockRepository = new WorldClockRepository(session);

      const identity = await identityRepository.upsert({
        id: this.identityConfiguration.userId,
        displayName: this.identityConfiguration.displayName,
        ...(this.identityConfiguration.kind ? { kind: this.identityConfiguration.kind } : {}),
      });
      const initialLife = await lifeRepository.create({ id: lifeId, ownerUserId: identity.id, name: parsed.lifeName });
      const room = await roomRepository.create(initialLife.id, generatedRoom.room);
      await roomSceneRepository.create(room.id, FIRST_ROOM_SCENE_DEFINITION);
      await new WorldEntityRepository(session).createFirstRoomVerticalSlice(initialLife.id, room.id);
      const clock = await worldClockRepository.create(initialLife.id, now);
      const identities = [];

      for (const [index, characterInput] of preparedCharacters.entries()) {
        const characterId = characterIds[index]!;
        identities.push(await persistCharacterRecords(session, {
          lifeId: initialLife.id,
          roomId: room.id,
          characterId,
          worldTime: now,
          character: characterInput,
          xMeters: spawnPoints[index]!.position.xMeters,
          yMeters: spawnPoints[index]!.position.yMeters,
          facingDegrees: spawnPoints[index]!.facingDegrees,
        }));
      }

      const worldEntityRepository = new WorldEntityRepository(session);
      await worldEntityRepository.createCharacterSubjectsAndSmallItems(
        initialLife.id,
        room.id,
        characterIds,
      );
      const wornJacketEntityId = await worldEntityRepository.findEntityIdByInstanceKey(initialLife.id, "worn_jacket");
      for (const [index, characterInput] of preparedCharacters.entries()) {
        await persistFoundationOdorSources(session, {
          lifeId: initialLife.id,
          roomId: room.id,
          characterId: characterIds[index]!,
          worldTime: now,
          character: characterInput,
          wornItemEntityId: index === 0 ? wornJacketEntityId : null,
        });
      }
      const persistedScene = await roomSceneRepository.findByRoomId(room.id);
      if (!persistedScene) throw new Error("创建角色主体和随身物品实体后无法重新读取场景");

      const life = await lifeRepository.setProtagonist(initialLife.id, characterIds[0]);
      const states = await characterStateRepository.findByCharacterIds([...characterIds]);
      const characters = identities.map((identityRecord) => {
        const state = states.get(identityRecord.id);
        if (!state) throw new Error(`角色 ${identityRecord.id} 的状态没有完成落库`);
        return { identity: identityRecord, ...state };
      });
      return DevelopmentLifeSnapshotSchema.parse({ identity, life, characters, room, scene: persistedScene, clock });
    });
  }

  public async generateCharacterAt(
    lifeId: string,
    input: { generationSeed: string | null; xMeters: number; yMeters: number },
  ): Promise<CharacterSkeleton> {
    const lifeSnapshot = await this.findSnapshot(lifeId);
    if (!lifeSnapshot) throw new SimulationRuntimeError("not_found", "没有找到这个人生存档");
    const runtimeSnapshot = await this.runtime.getActiveSnapshot(lifeId);
    const generationSeed = input.generationSeed ?? `developer-character:${randomUUID()}`;
    const character = generateCharacterFoundation({
      creationMode: "random_generated",
      controlMode: "autonomous",
      generationSeed,
      anchorDomainKeys: [],
      forcedComponentKeys: [],
    });
    const characterId = randomUUID();
    const roomCenter = lifeSnapshot.room.geometry.bounds;
    const centerX = (roomCenter.minX + roomCenter.maxX) / 2;
    const centerY = (roomCenter.minY + roomCenter.maxY) / 2;
    const facingDegrees = normalizeFacingDegrees(
      Math.atan2(centerY - input.yMeters, centerX - input.xMeters) * 180 / Math.PI,
    );
    const projection = projectNavigation(
      lifeSnapshot.room,
      applyRuntimeObjectStates(lifeSnapshot.scene, runtimeSnapshot.objectStates),
    );
    try {
      validateCharacterPlacements(projection, [
        ...runtimeSnapshot.spatialStates.map((state) => ({
          characterId: state.characterId,
          xMeters: state.xMeters,
          yMeters: state.yMeters,
          occupancyRadiusMeters: state.occupancyRadiusMeters,
        })),
        {
          characterId,
          xMeters: input.xMeters,
          yMeters: input.yMeters,
          occupancyRadiusMeters: character.occupancyRadiusMeters,
        },
      ]);
    } catch (error) {
      throw new SimulationRuntimeError(
        "conflict",
        error instanceof Error ? error.message : "选定位置不能放置角色",
      );
    }

    const identity = await this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      const created = await persistCharacterRecords(session, {
        lifeId,
        roomId: lifeSnapshot.room.id,
        characterId,
        worldTime: runtimeSnapshot.clock.worldTime,
        character,
        xMeters: input.xMeters,
        yMeters: input.yMeters,
        facingDegrees,
      });
      await new WorldEntityRepository(session).createCharacterSubjects(lifeId, [characterId]);
      await persistFoundationOdorSources(session, {
        lifeId,
        roomId: lifeSnapshot.room.id,
        characterId,
        worldTime: runtimeSnapshot.clock.worldTime,
        character,
      });
      return created;
    });
    await this.runtime.registerPersistedCharacterSpatialState(lifeId, {
      characterId,
      roomId: lifeSnapshot.room.id,
      xMeters: input.xMeters,
      yMeters: input.yMeters,
      facingDegrees,
      occupancyRadiusMeters: character.occupancyRadiusMeters,
    });
    return identity;
  }

  public async findSnapshot(lifeId: string): Promise<DevelopmentLifeSnapshot | null> {
    const identityRepository = new DeveloperIdentityRepository(this.database);
    const lifeRepository = new LifeRepository(this.database);
    const characterRepository = new CharacterRepository(this.database);
    const characterStateRepository = new CharacterStateRepository(this.database);
    const roomRepository = new RoomRepository(this.database);
    const roomSceneRepository = new RoomSceneRepository(this.database);
    const worldClockRepository = new WorldClockRepository(this.database);

    const identity = await identityRepository.findById(this.identityConfiguration.userId);
    if (!identity) return null;
    const life = await lifeRepository.findOwnedById(lifeId, identity.id);
    if (!life) return null;
    const identities = await characterRepository.findAllInLife(life.id);
    identities.sort((first, second) => {
      if (first.id === life.protagonistCharacterId) return -1;
      if (second.id === life.protagonistCharacterId) return 1;
      return first.id.localeCompare(second.id);
    });
    const room = await roomRepository.findFirstInLife(life.id);
    const clock = await worldClockRepository.findByLifeId(life.id);
    const storedScene = room ? await roomSceneRepository.findByRoomId(room.id) : null;
    if (identities.length === 0 || !room || !storedScene || !clock) return null;
    const scene = storedScene;
    const states = await characterStateRepository.findByCharacterIds(identities.map((character) => character.id));
    const characters = identities.flatMap((identityRecord) => {
      const state = states.get(identityRecord.id);
      return state ? [{ identity: identityRecord, ...state }] : [];
    });
    if (characters.length === 0) return null;
    return DevelopmentLifeSnapshotSchema.parse({ identity, life, characters, room, scene, clock });
  }

  public async updateCharacterAppearance(
    lifeId: string,
    characterId: string,
    request: UpdateCharacterAppearanceRequest,
  ) {
    const input = UpdateCharacterAppearanceRequestSchema.parse(request);
    const character = await new CharacterRepository(this.database).findByIdInLife(characterId, lifeId);
    if (!character) return null;
    return new CharacterStateRepository(this.database).updateAppearance(characterId, input.appearance);
  }

  public async findNavigationProjection(lifeId: string, roomId: string) {
    const snapshot = await this.findSnapshot(lifeId);
    if (!snapshot || snapshot.room.id !== roomId) return null;
    const runtimeSnapshot = await this.runtime.getActiveSnapshot(lifeId);
    return projectNavigation(snapshot.room, applyRuntimeObjectStates(snapshot.scene, runtimeSnapshot.objectStates));
  }
}
