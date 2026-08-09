import { resolve } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { LocalEmbeddedPostgres } from "../../../scripts/database/embeddedPostgres";
import type { DevelopmentLifeSnapshot } from "../../../shared/contracts/life";
import type { ServerConfig } from "../../../server/config/environment";
import { createHttpApp } from "../../../server/http/createApp";
import {
  createDatabaseRuntime,
  type DatabaseRuntime,
} from "../../../server/infrastructure/db/client";
import { migrateDatabase } from "../../../server/infrastructure/db/migrate";
import { SKILL_DEFINITIONS } from "../../../server/modules/simulation/characters/skillCatalog";
import { DecisionTendencyKeySchema } from "../../../server/modules/simulation/personality/contracts";
import { SimulationRuntimeCoordinator } from "../../../server/modules/simulation/runtime/simulationRuntimeCoordinator";
import { WorldEntityRepository } from "../../../server/modules/simulation/entities/repositories/worldEntityRepository";
import type {
  ModelCompletionRequest,
  ModelCompletionOptions,
  ModelCompletionResult,
  ModelGateway,
} from "../../../server/modules/model-runtime/contracts";
import { ModelGatewayError } from "../../../server/modules/model-runtime/contracts";
import { ModelRuntimeManager } from "../../../server/modules/model-runtime/modelRuntimeManager";
import { ConversationRepository } from "../../../server/modules/conversation/repositories/conversationRepository";
import { PerceptionService } from "../../../server/application/simulation/perceptionService";
import { MovementService } from "../../../server/application/simulation/movementService";
import { CharacterFacetMaterializer } from "../../../server/modules/simulation/characters/generation/characterFacetMaterializer";
import { SkillFacetMaterializer } from "../../../server/modules/simulation/characters/generation/skillFacetMaterializer";
import { CharacterRepository } from "../../../server/modules/simulation/characters/repositories/characterRepository";
import { CharacterStateRepository } from "../../../server/modules/simulation/characters/repositories/characterStateRepository";
import { CharacterSpatialRepository } from "../../../server/modules/simulation/characters/repositories/characterSpatialRepository";
import { OdorSourceRepository } from "../../../server/modules/simulation/perception/repositories/odorSourceRepository";
import { CharacterFacetKnowledgeRepository } from "../../../server/modules/simulation/perception/repositories/characterFacetKnowledgeRepository";
import { CharacterBatchGenerationService } from "../../../server/application/simulation/characterBatchGenerationService";
import { CharacterFacetDiscoveryService } from "../../../server/application/simulation/characterFacetDiscoveryService";
import { CharacterEventMaterializer } from "../../../server/modules/simulation/characters/events/characterEventMaterializer";
import { CharacterDraftActivationService } from "../../../server/application/simulation/characterDraftActivationService";
import { CharacterGenerationRepository } from "../../../server/modules/simulation/characters/repositories/characterGenerationRepository";
import { CharacterFacetRepository } from "../../../server/modules/simulation/characters/repositories/characterFacetRepository";
import { DeveloperLifeService } from "../../../server/application/development/developerLifeService";
import { createWorldAgentToolRegistry } from "../../../server/modules/agent-runtime/worldAgentToolRegistry";
import { resolveWorldAgentToolSupply } from "../../../server/modules/agent-runtime/worldAgentSupply";

class ScriptedModelGateway implements ModelGateway {
  public readonly requests: ModelCompletionRequest[] = [];
  private readonly script: Array<ModelCompletionResult | Error> = [];

  public describe() {
    return { available: true, provider: "test-provider", model: "test-role-model" } as const;
  }

  public enqueue(content: string, usage: Partial<ModelCompletionResult["usage"]> = {}) {
    this.script.push({
      content,
      usage: {
        inputTokens: usage.inputTokens ?? 100,
        outputTokens: usage.outputTokens ?? 20,
        cacheReadTokens: usage.cacheReadTokens ?? 0,
        cacheCreationTokens: usage.cacheCreationTokens ?? 0,
        evidence: usage.evidence ?? "provider_reported",
      },
    });
  }

  public fail(code = "TEST_MODEL_FAILURE") {
    this.script.push(new ModelGatewayError(code, "测试模型按脚本失败"));
  }

  public async complete(request: ModelCompletionRequest, options?: ModelCompletionOptions): Promise<ModelCompletionResult> {
    this.requests.push(request);
    const next = this.script.shift();
    if (!next) throw new Error("测试模型脚本已经用完");
    if (next instanceof Error) throw next;
    if (options?.onTextDelta) {
      const pivot = Math.max(1, Math.floor(next.content.length / 2));
      const first = next.content.slice(0, pivot);
      options.onTextDelta(first, first);
      options.onTextDelta(next.content.slice(pivot), next.content);
    }
    return next;
  }
}

class BlockingModelGateway implements ModelGateway {
  public readonly requests: ModelCompletionRequest[] = [];
  public readonly started: Promise<void>;
  private markStarted!: () => void;

  public constructor() {
    this.started = new Promise((resolve) => { this.markStarted = resolve; });
  }

  public describe() {
    return { available: true, provider: "blocking-test-provider", model: "blocking-test-model" } as const;
  }

  public async complete(request: ModelCompletionRequest, options?: ModelCompletionOptions): Promise<ModelCompletionResult> {
    this.requests.push(request);
    this.markStarted();
    return new Promise((_resolve, reject) => {
      const cancel = () => reject(new ModelGatewayError("MODEL_CANCELLED", "测试调用已取消"));
      if (options?.signal?.aborted) cancel();
      else options?.signal?.addEventListener("abort", cancel, { once: true });
    });
  }
}

class PipelineAwareModelGateway implements ModelGateway {
  public readonly requests: ModelCompletionRequest[] = [];

  public describe(pipeline: ModelCompletionRequest["pipeline"] = "character_reply") {
    return pipeline === "action_translator"
      ? { available: true, provider: "translator-provider", model: "translator-model" }
      : { available: false, provider: "reply-provider", model: "reply-disabled" };
  }

  public async complete(request: ModelCompletionRequest): Promise<ModelCompletionResult> {
    this.requests.push(request);
    return {
      content: JSON.stringify({ actionKey: "wait_for", arguments: { durationWorldSeconds: 1 } }),
      usage: {
        inputTokens: 10,
        outputTokens: 8,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        evidence: "provider_reported",
      },
    };
  }
}

const reservePort = () => new Promise<number>((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      reject(new Error("无法为第一批集成测试分配隔离数据库端口"));
      return;
    }
    server.close((error) => error ? reject(error) : resolvePort(address.port));
  });
});

// 每次测试进程向系统申请空闲端口，避免 PID 映射越过 65535 或碰到残留实例。
const POSTGRES_PORT = await reservePort();
const POSTGRES_INSTANCE_ID = `${process.pid}-${randomUUID()}`;
const postgres = new LocalEmbeddedPostgres({
  // Windows 自定义停库路径不会让上游库清理旧目录；每轮使用唯一目录，避免 PID
  // 复用后拿新的随机口令连接旧集群而出现伪造的鉴权失败。
  databaseDirectory: resolve(`var/postgres/test-batch-one-${POSTGRES_INSTANCE_ID}`),
  port: POSTGRES_PORT,
  user: "one_life_test",
  password: randomBytes(32).toString("base64url"),
  database: "one_life_test",
  persistent: false,
  verbose: process.env.ONE_LIFE_TEST_POSTGRES_VERBOSE === "true",
});

const createConfig = (developerIdentityEnabled = true): ServerConfig => ({
  appEnvironment: "test",
  host: "127.0.0.1",
  port: 43_110,
  databaseUrl: postgres.connectionString,
  developerIdentity: {
    enabled: developerIdentityEnabled,
    userId: "00000000-0000-4000-8000-000000000001",
    displayName: "第一批验收开发者",
  },
  playerClient: {
    enabled: false,
    localBootstrapEnabled: false,
    userId: "00000000-0000-4000-8000-000000000001",
    displayName: "第一批验收玩家",
  },
  webDistPath: resolve("var/non-existent-web-dist"),
  modelRuntime: {
    provider: "disabled",
    timeoutMilliseconds: 120_000,
  },
  modelRuntimeEncryption: {
    developmentKeyPath: "var/secrets/test-model-runtime.key",
  },
});

const characterInput = (
  controlMode: "player_direct" | "autonomous",
  name: string,
  sexAtBirth: "female" | "male",
) => ({
  controlMode,
  name,
  sexAtBirth,
  startingAgeYears: 18,
  expressionNotes: controlMode === "autonomous" ? "言行自然，但不由数值倾向决定表达措辞。" : "",
  appearance: {
    visualBounds: { lengthMeters: 0.48, widthMeters: 0.28, heightMeters: 1.68 },
    silhouette: "身形匀称的人",
    dominantColors: ["深棕色", "米白色"],
    factsByTier: {
      far: ["一个身形匀称的人"],
      medium: ["头发齐到耳后，上身衣摆落在腰线附近"],
      near: ["眉毛平直，鼻梁较窄，衣领边缘缝着一圈细线"],
      intimate: ["右眼下方有一颗浅褐色小痣，衣领左侧缝线末端打着一个线结"],
    },
    partiallyExposedFactsByTier: { far: [], medium: [], near: [], intimate: [] },
  },
  occupancyRadiusMeters: 0.28,
  senses: {
    fieldOfViewDegrees: 120,
    maxVisionMeters: 12,
    visionSensitivity: 50,
    hearingSensitivity: 50,
  },
  skills: SKILL_DEFINITIONS.map((skill, index) => ({
    skillKey: skill.key,
    level: index % 21,
    experience: 0,
    talent: index % 3 === 0 ? "gifted" as const : "ordinary" as const,
  })),
  decisionTendencies: DecisionTendencyKeySchema.options.map((key) => ({ key, value: 50, confidence: 80 })),
  body: {
    bodyPlanKey: sexAtBirth === "female" ? "female_standard" as const : "male_standard" as const,
    baseDevelopment: 100,
    baseIntegrity: 100,
    measurementOverrides: [],
    conditions: controlMode === "autonomous" ? [
      { definitionKey: "left_lower_leg", conditionKey: "fracture" as const, affectedTissueKey: "bone", severity: 60, pain: 65, bleedingRateMlPerMin: 0, infectionLevel: 0 },
    ] : [],
  },
});

const lifeInput = () => ({
  lifeName: "第一间房验收人生",
  characters: [
    characterInput("player_direct", "星依", "female"),
    characterInput("autonomous", "房间同伴", "male"),
  ],
});

describe("batch one application foundation", () => {
  let database: DatabaseRuntime;
  let simulationRuntime: SimulationRuntimeCoordinator;
  const app = (developerIdentityEnabled = true, modelGateway?: ModelGateway) => createHttpApp({
    config: createConfig(developerIdentityEnabled),
    database,
    simulationRuntime,
    ...(modelGateway ? { modelGateway } : {}),
  });

  beforeAll(async () => {
    await postgres.start();
    database = createDatabaseRuntime(postgres.connectionString);
    await migrateDatabase(database.db);
    simulationRuntime = new SimulationRuntimeCoordinator(database.db);
  }, 180_000);

  afterAll(async () => {
    await simulationRuntime?.stop();
    await database?.close();
    await postgres.stop();
  }, 60_000);

  it("只在本机开发配置下签发原生客户端临时会话", async () => {
    const config = createConfig(false);
    const localToken = "local-player-bootstrap-token-longer-than-thirty-two";
    config.playerClient = {
      enabled: true,
      localBootstrapEnabled: true,
      token: localToken,
      userId: "00000000-0000-4000-8000-000000000001",
      displayName: "本地玩家",
    };
    const response = await request(createHttpApp({ config, database, simulationRuntime }))
      .post("/api/player/local-session")
      .expect(200);

    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({ protocolVersion: 14, accessToken: localToken });
  });

  it("玩家客户端读取完整创建目录并创建自己拥有的人生", async () => {
    const config = createConfig(false);
    const playerToken = "player-create-life-token-longer-than-thirty-two";
    config.playerClient = {
      enabled: true,
      localBootstrapEnabled: false,
      token: playerToken,
      userId: "00000000-0000-4000-8000-000000000002",
      displayName: "原生玩家",
    };
    const testApp = createHttpApp({ config, database, simulationRuntime });
    const authorize = { Authorization: `Bearer ${playerToken}` };

    const catalogs = await request(testApp)
      .get("/api/player/catalogs/characters")
      .set(authorize)
      .expect(200);
    expect(catalogs.body).toMatchObject({
      protocolVersion: 14,
      catalogs: {
        skills: expect.any(Array),
        bodyParts: expect.any(Array),
        decisionTendencyKeys: expect.any(Array),
      },
    });
    expect(catalogs.body.catalogs.skills).toHaveLength(SKILL_DEFINITIONS.length);

    const created = await request(testApp)
      .post("/api/player/lives")
      .set(authorize)
      .send({ ...lifeInput(), lifeName: "原生端新人生" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      protocolVersion: 14,
      life: { name: "原生端新人生", ownerUserId: config.playerClient.userId, status: "active" },
    });

    const lives = await request(testApp).get("/api/player/lives").set(authorize).expect(200);
    expect(lives.body.lives).toHaveLength(1);
    expect(lives.body.lives[0].id).toBe(created.body.life.id);

    const snapshot = await request(testApp)
      .get(`/api/player/lives/${created.body.life.id}/snapshot`)
      .set(authorize)
      .expect(200);
    const playerId = snapshot.body.life.characters.find(
      (character: { control: { controlMode: string } }) => character.control.controlMode === "player_direct",
    ).identity.id as string;
    const autonomousProjection = snapshot.body.life.characters.find(
      (character: { control: { controlMode: string } }) => character.control.controlMode === "autonomous",
    );
    expect(autonomousProjection.identity).toMatchObject({ sexAtBirth: null, birthAt: null });
    expect(snapshot.body.runtime.objectStates.find((state: { objectKey: string }) => state.objectKey === "paper_note"))
      .toBeUndefined();
    expect(snapshot.body.life.scene.objects.find((object: { key: string }) => object.key === "paper_note"))
      .toBeUndefined();
    expect(snapshot.body.runtime.objectStates.every((state: { playerProjectionSource?: string }) =>
      state.playerProjectionSource === "scene_projection" || state.playerProjectionSource === "physical_possession"))
      .toBe(true);
    expect(snapshot.body.life.characters.find(
      (character: { identity: { id: string } }) => character.identity.id === playerId,
    ).profile.appearance).toMatchObject({
      visualBounds: { lengthMeters: 0.48, widthMeters: 0.28, heightMeters: 1.68 },
      factsByTier: { far: ["一个身形匀称的人"] },
      version: 1,
    });
    const inspected = await request(testApp)
      .post(`/api/player/lives/${created.body.life.id}/commands`)
      .set(authorize)
      .send({
        protocolVersion: 14,
        commandId: randomUUID(),
        type: "inspect_target",
        request: { actorId: playerId, target: { kind: "scene_object", key: "small_ring" } },
      })
      .expect(200);
    expect(inspected.body).toMatchObject({
      protocolVersion: 14,
      commandType: "inspect_target",
      observation: {
        target: { kind: "scene_object", key: "small_ring" },
        visible: false,
        tier: null,
        description: { placement: null, lines: [] },
        facts: [],
        reasonCodes: ["below_detail_threshold"],
      },
    });
    const inspectedSelf = await request(testApp)
      .post(`/api/player/lives/${created.body.life.id}/commands`)
      .set(authorize)
      .send({
        protocolVersion: 14,
        commandId: randomUUID(),
        type: "inspect_target",
        request: { actorId: playerId, target: { kind: "character", characterId: playerId } },
      })
      .expect(200);
    expect(inspectedSelf.body.observation).toMatchObject({
      target: { kind: "character", characterId: playerId },
      visible: true,
      tier: "intimate",
      distanceMeters: 0,
      facts: expect.arrayContaining([
        "一个身形匀称的人",
        "右眼下方有一颗浅褐色小痣，衣领左侧缝线末端打着一个线结",
      ]),
    });
    const afterInspection = await request(testApp)
      .get(`/api/player/lives/${created.body.life.id}/snapshot`)
      .set(authorize)
      .expect(200);
    expect(afterInspection.body.runtime.actions).toEqual([]);

    await database.pool.query(
      'UPDATE "simulation_character_profiles" SET "appearance" = NULL WHERE "character_id" = $1',
      [playerId],
    );
    const missingAppearance = await request(testApp)
      .post(`/api/player/lives/${created.body.life.id}/commands`)
      .set(authorize)
      .send({
        protocolVersion: 14,
        commandId: randomUUID(),
        type: "inspect_target",
        request: { actorId: playerId, target: { kind: "character", characterId: playerId } },
      })
      .expect(200);
    expect(missingAppearance.body.observation).toMatchObject({
      visible: false,
      facts: [],
      reasonCodes: ["appearance_unregistered"],
    });
    const restoredAppearance = lifeInput().characters[0]!.appearance;
    const updatedAppearance = await request(testApp)
      .put(`/api/player/lives/${created.body.life.id}/characters/${playerId}/appearance`)
      .set(authorize)
      .send({ appearance: restoredAppearance })
      .expect(200);
    expect(updatedAppearance.body.profile.appearance).toMatchObject({
      ...restoredAppearance,
      version: 1,
    });

    const autonomousId = autonomousProjection.identity.id as string;
    const spatialRepository = new CharacterSpatialRepository(database.db);
    const storedAutonomousSpatial = await spatialRepository.findByCharacterId(autonomousId);
    if (!storedAutonomousSpatial) throw new Error("观察记忆测试缺少自主角色空间状态");
    const placeAutonomous = async (xMeters: number) => {
      const spatial = { ...storedAutonomousSpatial, xMeters, yMeters: 1.5 };
      await spatialRepository.saveMany([spatial]);
      await simulationRuntime.registerPersistedCharacterSpatialState(created.body.life.id, spatial);
    };
    const perception = new PerceptionService(database.db, simulationRuntime);
    try {
      await placeAutonomous(8.2);
      const firstFarObservation = await perception.inspectTarget(created.body.life.id, {
        actorId: playerId,
        target: { kind: "character", characterId: autonomousId },
      });
      expect(firstFarObservation).toMatchObject({
        visible: true,
        tier: "far",
        observedCharacterIdentity: null,
      });

      await placeAutonomous(4);
      const firstMediumObservation = await perception.inspectTarget(created.body.life.id, {
        actorId: playerId,
        target: { kind: "character", characterId: autonomousId },
      });
      expect(["medium", "near", "intimate"]).toContain(firstMediumObservation.tier);
      expect(firstMediumObservation.observedCharacterIdentity).toMatchObject({
        sex: "male",
        apparentAgeRange: {
          minimumYears: expect.any(Number),
          maximumYears: expect.any(Number),
        },
      });

      await placeAutonomous(8.2);
      const rememberedFarObservation = await new PerceptionService(database.db, simulationRuntime).inspectTarget(
        created.body.life.id,
        {
          actorId: playerId,
          target: { kind: "character", characterId: autonomousId },
        },
      );
      expect(rememberedFarObservation).toMatchObject({
        visible: true,
        tier: "far",
        observedCharacterIdentity: firstMediumObservation.observedCharacterIdentity,
      });
      const memoryRows = await database.pool.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM "simulation_character_observation_memories" WHERE "observer_character_id" = $1 AND "target_character_id" = $2',
        [playerId, autonomousId],
      );
      expect(Number(memoryRows.rows[0]?.count ?? 0)).toBe(1);
    } finally {
      await spatialRepository.saveMany([storedAutonomousSpatial]);
      await simulationRuntime.registerPersistedCharacterSpatialState(created.body.life.id, storedAutonomousSpatial);
    }
  });

  it("零模型创建随机角色并持久化 v2 外貌、稀疏技能与唯一延迟分面", async () => {
    const config = createConfig(false);
    const playerToken = "generated-character-token-longer-than-thirty-two";
    config.playerClient = {
      enabled: true,
      localBootstrapEnabled: false,
      token: playerToken,
      userId: "00000000-0000-4000-8000-000000000003",
      displayName: "随机角色验收玩家",
    };
    const testApp = createHttpApp({ config, database, simulationRuntime });
    const authorize = { Authorization: `Bearer ${playerToken}` };
    const generatedRequest = {
      lifeName: "随机人物人生",
      characters: [
        {
          creationMode: "random_generated",
          controlMode: "player_direct",
          generationSeed: "integration-generated-player",
          name: "生成玩家",
          sexAtBirth: "female",
          startingAgeYears: 28,
          anchorDomainKeys: ["activity.endurance"],
          forcedComponentKeys: ["trace.endurance_trained"],
        },
        {
          creationMode: "random_generated",
          controlMode: "autonomous",
          generationSeed: "integration-generated-autonomous",
          name: "生成同伴",
          sexAtBirth: "male",
          startingAgeYears: 41,
          anchorDomainKeys: ["activity.manual_labor"],
          forcedComponentKeys: ["trace.manual_hand_wear", "marker.scar_linear_narrow"],
        },
      ],
    };

    const created = await request(testApp)
      .post("/api/player/lives")
      .set(authorize)
      .send(generatedRequest)
      .expect(201);
    const snapshot = await request(testApp)
      .get(`/api/player/lives/${created.body.life.id}/snapshot`)
      .set(authorize)
      .expect(200);
    expect(snapshot.body.life.characters).toHaveLength(2);
    const storedIdentities = await new CharacterRepository(database.db).findAllInLife(created.body.life.id);
    const storedStates = await new CharacterStateRepository(database.db).findByCharacterIds(
      storedIdentities.map((identity) => identity.id),
    );
    for (const character of storedIdentities) {
      expect(character).toMatchObject({
        creationMode: "random_generated",
        generatorVersion: expect.stringContaining("character-foundation"),
        generationSeed: expect.any(String),
      });
      const state = storedStates.get(character.id)!;
      expect(state.profile.appearance).toMatchObject({
        version: 2,
        generator: { source: "generated" },
        measurements: { heightCentimeters: expect.any(Number), weightKilograms: expect.any(Number) },
        componentInstances: expect.any(Array),
      });
      expect(state.skills).toHaveLength(6);
      expect(state.skills.some((skill: { skillKey: string }) => skill.skillKey === "medicine")).toBe(false);
      expect(state.facets).toEqual(expect.arrayContaining([
        expect.objectContaining({ facetKey: "appearance.base", materializedBy: "simulation" }),
      ]));
    }

    const protagonistProjection = snapshot.body.life.characters.find(
      (character: { control: { controlMode: string } }) => character.control.controlMode === "player_direct",
    );
    const autonomousProjection = snapshot.body.life.characters.find(
      (character: { control: { controlMode: string } }) => character.control.controlMode === "autonomous",
    );
    expect(protagonistProjection).toMatchObject({ detailAccess: "full", skills: expect.any(Array) });
    expect(protagonistProjection.skills).toHaveLength(6);
    expect(autonomousProjection).toMatchObject({
      detailAccess: "observable_only",
      profile: { appearance: null, expressionNotes: "" },
      senses: null,
      skills: [],
      facets: [],
      detailStates: { appearance: "observe_current", skills: "unknown", facets: "unknown" },
    });
    expect(autonomousProjection.identity).toMatchObject({ generatorVersion: null, generationSeed: null });
    const autonomousIdentity = storedIdentities.find((identity) => identity.id === autonomousProjection.identity.id)!;
    const autonomousState = storedStates.get(autonomousIdentity.id)!;
    if (autonomousState.profile.appearance?.version !== 2) throw new Error("测试自主角色缺少 v2 外貌");
    const marker = autonomousState.profile.appearance.markers[0]!;
    expect(marker.markerType).toBe("scar_linear_narrow");
    expect(marker.originFacetKey).toMatch(/^marker_origin:/);

    const materializer = new CharacterFacetMaterializer(database.db);
    const input = {
      lifeId: created.body.life.id as string,
      characterId: autonomousIdentity.id,
      markerId: marker.markerId as string,
      worldTime: snapshot.body.life.clock.worldTime as string,
      materializedBy: "developer" as const,
    };
    const concurrent = await Promise.all([
      materializer.materializeMarkerOrigin(input),
      materializer.materializeMarkerOrigin(input),
    ]);
    expect(concurrent.filter((result) => result.created)).toHaveLength(1);
    expect(concurrent[0]!.record).toEqual(concurrent[1]!.record);
    expect(concurrent[0]!.record.payload).toMatchObject({
      markerId: marker.markerId,
      markerType: "scar_linear_narrow",
      cause: { narrativeStatus: "event_skeleton_only" },
    });

    const occupationInput = {
      lifeId: created.body.life.id as string,
      characterId: autonomousIdentity.id,
      worldTime: snapshot.body.life.clock.worldTime as string,
      materializedBy: "developer" as const,
    };
    const firstOccupation = await materializer.materializeOccupation(occupationInput);
    const replayedOccupation = await materializer.materializeOccupation(occupationInput);
    expect(firstOccupation.created).toBe(true);
    expect(replayedOccupation.created).toBe(false);
    expect(replayedOccupation.record).toEqual(firstOccupation.record);
    expect(firstOccupation.record).toMatchObject({
      facetKey: "occupation.primary",
      payload: { status: "materialized", relatedSkillKeys: expect.any(Array) },
    });

    const speechInput = {
      lifeId: created.body.life.id as string,
      characterId: autonomousIdentity.id,
      facetKey: "speech.observable" as const,
      worldTime: snapshot.body.life.clock.worldTime as string,
      materializedBy: "developer" as const,
    };
    const concurrentSpeech = await Promise.all([
      materializer.materializeProgressiveFacet(speechInput),
      materializer.materializeProgressiveFacet(speechInput),
    ]);
    expect(concurrentSpeech.filter((result) => result.created)).toHaveLength(1);
    expect(concurrentSpeech[0]!.record).toEqual(concurrentSpeech[1]!.record);
    expect(concurrentSpeech[0]!.record).toMatchObject({
      facetKey: "speech.observable",
      payload: {
        componentKeys: expect.any(Array),
        summaryFacts: expect.arrayContaining([expect.any(String)]),
        generationReceipt: { basisFacetKeys: expect.arrayContaining(["occupation.primary"]) },
      },
    });

    const eventMaterializer = new CharacterEventMaterializer(database.db);
    const experienceInput = {
      lifeId: created.body.life.id as string,
      characterId: autonomousIdentity.id,
      worldTime: snapshot.body.life.clock.worldTime as string,
      materializedBy: "developer" as const,
    };
    const concurrentExperiences = await Promise.all([
      eventMaterializer.materializeExperienceFacet(experienceInput),
      eventMaterializer.materializeExperienceFacet(experienceInput),
    ]);
    expect(concurrentExperiences.filter((result) => result.created)).toHaveLength(1);
    const firstExperience = concurrentExperiences.find((result) => result.created)!;
    const replayedExperience = concurrentExperiences.find((result) => !result.created)!;
    expect(firstExperience.created).toBe(true);
    expect(replayedExperience.created).toBe(false);
    expect(replayedExperience.record).toEqual(firstExperience.record);
    expect(firstExperience.events.length).toBeGreaterThanOrEqual(3);
    expect(firstExperience.events.length).toBeLessThanOrEqual(5);
    expect(new Set(firstExperience.events.map((event) => event.signature)).size).toBe(firstExperience.events.length);
    expect(firstExperience.record).toMatchObject({
      facetKey: "experience.known_events",
      payload: {
        eventIds: expect.arrayContaining([expect.any(String)]),
        summaryFacts: expect.arrayContaining([expect.any(String)]),
        generationReceipt: { basisFacetKeys: expect.arrayContaining(["speech.observable"]) },
        narrativeExpansion: { status: "not_requested", sourceEventIds: expect.any(Array) },
      },
    });

    const observerCharacterId = snapshot.body.life.characters[0].identity.id as string;
    const knowledgeRepository = new CharacterFacetKnowledgeRepository(database.db);
    await Promise.all([
      knowledgeRepository.remember({
        observerCharacterId,
        targetCharacterId: autonomousIdentity.id,
        facetKey: "speech.observable",
        knowledgeLevel: 2,
        observedComponentKeys: ["speech.voice.clear_even"],
        observedFacts: ["第一次只听清了声线。"],
        sourceKinds: ["direct_speech"],
        sourceReferences: ["sound:test-first"],
        firstObservedAtWorldTime: snapshot.body.life.clock.worldTime as string,
        lastObservedAtWorldTime: snapshot.body.life.clock.worldTime as string,
        rulesVersion: 2,
      }),
      knowledgeRepository.remember({
        observerCharacterId,
        targetCharacterId: autonomousIdentity.id,
        facetKey: "speech.observable",
        knowledgeLevel: 3,
        observedComponentKeys: ["speech.pace.measured"],
        observedFacts: ["后来又听清了说话节奏。"],
        sourceKinds: ["direct_speech"],
        sourceReferences: ["sound:test-second"],
        firstObservedAtWorldTime: snapshot.body.life.clock.worldTime as string,
        lastObservedAtWorldTime: snapshot.body.life.clock.worldTime as string,
        rulesVersion: 2,
      }),
    ]);
    expect(await knowledgeRepository.find(observerCharacterId, autonomousIdentity.id, "speech.observable"))
      .toMatchObject({
        knowledgeLevel: 3,
        observedComponentKeys: expect.arrayContaining(["speech.voice.clear_even", "speech.pace.measured"]),
        observedFacts: expect.arrayContaining(["第一次只听清了声线。", "后来又听清了说话节奏。"]),
      });

    const skillMaterializer = new SkillFacetMaterializer(database.db);
    const skillInput = {
      lifeId: created.body.life.id as string,
      characterId: autonomousIdentity.id,
      skillKey: "medicine",
      worldTime: snapshot.body.life.clock.worldTime as string,
      materializedBy: "developer" as const,
    };
    const firstSkill = await skillMaterializer.materialize(skillInput);
    const replayedSkill = await skillMaterializer.materialize(skillInput);
    expect(firstSkill.created).toBe(true);
    expect(replayedSkill.created).toBe(false);
    expect(replayedSkill.skill).toEqual(firstSkill.skill);

    const observedSelf = await new PerceptionService(database.db, simulationRuntime).inspectTarget(
      created.body.life.id,
      {
        actorId: snapshot.body.life.characters[0].identity.id,
        target: { kind: "character", characterId: snapshot.body.life.characters[0].identity.id },
      },
    );
    expect(observedSelf.olfactory).toMatchObject({
      detected: true,
      reasonCodes: ["source_aggregation"],
    });
  });

  it("本机玩家按需读取调试导航、生成角色、调整正式时间并安全保存 API 配置", async () => {
    const config = createConfig(false);
    const playerToken = "local-player-tools-token-longer-than-thirty-two";
    config.playerClient = {
      enabled: true,
      localBootstrapEnabled: true,
      token: playerToken,
      userId: "00000000-0000-4000-8000-000000000003",
      displayName: "本机工具玩家",
    };
    const manager = new ModelRuntimeManager(database.db, config);
    await manager.initialize();
    const testApp = createHttpApp({
      config,
      database,
      simulationRuntime,
      modelGateway: manager,
      modelRuntimeSettings: manager,
    });
    const authorize = { Authorization: `Bearer ${playerToken}` };
    const created = await request(testApp)
      .post("/api/player/lives")
      .set(authorize)
      .send({ ...lifeInput(), lifeName: "本机调试人生" })
      .expect(201);
    const lifeId = created.body.life.id as string;

    const navigation = await request(testApp)
      .get(`/api/player/lives/${lifeId}/developer/navigation`)
      .set(authorize)
      .expect(200);
    expect(navigation.body.navigation.cells.length).toBeGreaterThan(100);

    const seededFirst = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/characters`)
      .set(authorize)
      .send({ generation: { mode: "seeded", seed: "developer-spawn-repeatable" }, position: { xMeters: 2, yMeters: 3 } })
      .expect(201);
    expect(seededFirst.body.character).toMatchObject({
      creationMode: "random_generated",
      generationSeed: "developer-spawn-repeatable",
      generatorVersion: expect.stringContaining("character-foundation"),
    });
    expect(seededFirst.body.snapshot.life.characters).toHaveLength(3);
    expect(seededFirst.body.snapshot.runtime.spatialStates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        characterId: seededFirst.body.character.id,
        xMeters: 2,
        yMeters: 3,
      }),
    ]));

    const speechFacet = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/characters/${seededFirst.body.character.id}/facets/speech.observable`)
      .set(authorize)
      .expect(201);
    expect(speechFacet.body).toMatchObject({
      protocolVersion: 14,
      created: true,
      facet: {
        characterId: seededFirst.body.character.id,
        facetKey: "speech.observable",
        materializedBy: "developer",
      },
    });
    expect(speechFacet.body.facet.payload.generationReceipt.basisFacetKeys).toContain("appearance.base");

    const replayedSpeechFacet = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/characters/${seededFirst.body.character.id}/facets/speech.observable`)
      .set(authorize)
      .expect(200);
    expect(replayedSpeechFacet.body).toEqual({
      ...speechFacet.body,
      created: false,
    });

    const experienceFacet = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/characters/${seededFirst.body.character.id}/facets/experience.known_events`)
      .set(authorize)
      .expect(201);
    expect(experienceFacet.body.facet.payload.generationReceipt.basisFacetKeys).toContain("speech.observable");

    await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/characters/${seededFirst.body.character.id}/facets/private.unknown`)
      .set(authorize)
      .expect(400);

    const seededSecond = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/characters`)
      .set(authorize)
      .send({ generation: { mode: "seeded", seed: "developer-spawn-repeatable" }, position: { xMeters: 2, yMeters: 4.5 } })
      .expect(201);
    const generatedStates = await new CharacterStateRepository(database.db).findByCharacterIds([
      seededFirst.body.character.id as string,
      seededSecond.body.character.id as string,
    ]);
    expect(generatedStates.get(seededFirst.body.character.id)?.profile.appearance)
      .toEqual(generatedStates.get(seededSecond.body.character.id)?.profile.appearance);
    expect(await new WorldEntityRepository(database.db).findCharacterSubjectEntityId(seededFirst.body.character.id))
      .not.toBeNull();

    const automaticSpeech = await new PerceptionService(database.db, simulationRuntime).speak(lifeId, {
      actorId: seededSecond.body.character.id as string,
      idempotencyKey: "progressive-speech-automatic-materialization",
      content: "这一次说话会正式定型可听见的言谈资料。",
      volume: "normal",
    });
    expect(automaticSpeech.soundEvent.factsByTier.medium.join(" ")).not.toContain(seededSecond.body.character.name);
    expect(automaticSpeech.soundEvent.factsByTier.medium).toHaveLength(3);
    expect(await new CharacterFacetKnowledgeRepository(database.db).find(
      seededFirst.body.character.id as string,
      seededSecond.body.character.id as string,
      "speech.observable",
    )).toMatchObject({ sourceKinds: ["direct_speech"], knowledgeLevel: expect.any(Number) });
    await simulationRuntime.stopAction(lifeId, automaticSpeech.action.id);

    const randomGenerated = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/characters`)
      .set(authorize)
      .send({ generation: { mode: "random" }, position: { xMeters: 3.5, yMeters: 5.5 } })
      .expect(201);
    expect(randomGenerated.body.character.generationSeed).toMatch(/^developer-character:/);
    expect(randomGenerated.body.snapshot.life.characters).toHaveLength(5);

    await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/characters`)
      .set(authorize)
      .send({ generation: { mode: "random" }, position: { xMeters: 5, yMeters: 5 } })
      .expect(409);
    expect((await new CharacterRepository(database.db).findAllInLife(lifeId))).toHaveLength(5);

    const batch = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/character-batches`)
      .set(authorize)
      .send({
        idempotencyKey: "developer-management-batch-v1",
        batchSeed: "developer-management-batch-seed",
        count: 3,
        publicRoleKey: "craftsperson",
        firstFacetKey: "experience.known_events",
        anchorDomainKeys: [],
        ageRange: { minimumYears: 18, maximumYears: 70 },
        specialGroups: [],
      })
      .expect(201);
    expect(batch.body).toMatchObject({ protocolVersion: 14, created: true, characterCount: 3 });

    const managed = await request(testApp)
      .get(`/api/player/lives/${lifeId}/developer/managed-characters?offset=0&limit=20`)
      .set(authorize)
      .expect(200);
    const drafts = managed.body.characters.filter((character: { foundationState: string }) =>
      character.foundationState === "draft");
    expect(drafts).toHaveLength(3);
    expect(drafts[0]).toMatchObject({ publicRoleKey: "craftsperson", canDelete: true });
    expect(created.body.life.protagonistCharacterId).toEqual(expect.any(String));

    await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/managed-characters/batch-delete`)
      .set(authorize)
      .send({ characterIds: [drafts[1].id, created.body.life.protagonistCharacterId] })
      .expect(409);
    expect(await new CharacterRepository(database.db).findByIdInLife(drafts[1].id, lifeId)).not.toBeNull();

    const discovered = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/managed-characters/${drafts[0].id}/discover-facet`)
      .set(authorize)
      .send({ facetKey: "experience.known_events" })
      .expect(201);
    expect(discovered.body.knowledge).toMatchObject({
      targetCharacterId: drafts[0].id,
      facetKey: "experience.known_events",
      sourceKinds: ["developer_probe"],
    });
    expect(discovered.body.knowledge.observedFacts.join(" ")).not.toMatch(/正文只是|记录只在|没有额外评价/);
    expect(discovered.body.knowledge.observedFacts.join(" ")).not.toMatch(/同类|比原先|做过一件/);
    expect(discovered.body.knowledge.experienceContext).toMatchObject({
      rendererVersion: "character-experience-text-v4",
      facts: expect.any(Array),
      references: expect.any(Array),
    });
    const experienceContext = discovered.body.knowledge.experienceContext;
    expect(experienceContext.facts).toHaveLength(discovered.body.events.length);
    expect(new Set(experienceContext.references.map((reference: { referenceKey: string }) => reference.referenceKey)).size)
      .toBe(experienceContext.references.length);
    expect(experienceContext.references.length).toBeLessThan(
      experienceContext.facts.reduce((sum: number, fact: { referenceKeys: string[] }) => sum + fact.referenceKeys.length, 0),
    );
    expect(experienceContext.facts.every((fact: { segments: Array<{ kind: string }> }) =>
      fact.segments.some((segment) => segment.kind === "reference"))).toBe(true);
    expect(experienceContext.facts.every((fact: { semanticFrame?: { actionRootKey?: string; predicateSet?: unknown } }) =>
      typeof fact.semanticFrame?.actionRootKey === "string" && fact.semanticFrame.predicateSet !== undefined)).toBe(true);
    expect(discovered.body.facet.payload).toMatchObject({
      eventIds: expect.arrayContaining([expect.any(String)]),
      narrativeExpansion: { status: "not_requested" },
    });
    expect(discovered.body.events.length).toBeGreaterThanOrEqual(3);
    const managedAfterExperience = await request(testApp)
      .get(`/api/player/lives/${lifeId}/developer/managed-characters?offset=0&limit=20`)
      .set(authorize)
      .expect(200);
    expect(managedAfterExperience.body.characters.find((character: { id: string }) =>
      character.id === drafts[0].id)).toMatchObject({ canDelete: false });
    await request(testApp)
      .delete(`/api/player/lives/${lifeId}/developer/managed-characters/${drafts[0].id}`)
      .set(authorize)
      .expect(409);
    expect(new Set(discovered.body.events.map((event: { signature: string }) => event.signature)).size)
      .toBe(discovered.body.events.length);
    expect(new Set(discovered.body.events.map((event: { skeleton: { actionRootKey: string } }) => event.skeleton.actionRootKey)).size)
      .toBe(discovered.body.events.length);
    const referencedObjectDefinitions = discovered.body.events
      .flatMap((event: { skeleton: { object: { definitionKey: string } | null } }) =>
        event.skeleton.object ? [event.skeleton.object.definitionKey] : []);
    expect(new Set(referencedObjectDefinitions).size).toBe(referencedObjectDefinitions.length);
    expect(discovered.body.events[0]).toMatchObject({
      id: discovered.body.facet.payload.eventIds[0],
      skeleton: {
        place: { roomId: expect.any(String), displayName: "基础房间" },
        truthStatus: "established_event",
        narrativeExpansion: { status: "not_requested", contractVersion: 1 },
      },
    });
    const eventIds = discovered.body.events.map((event: { id: string }) => event.id);
    const [storedWorldEvents, subjectLinks] = await Promise.all([
      database.pool.query<{ count: number }>(
        'select count(*)::int as count from "simulation_world_events" where "id" = any($1::uuid[])',
        [eventIds],
      ),
      database.pool.query<{ count: number }>(
        `select count(*)::int as count from "simulation_world_event_characters"
         where "event_id" = any($1::uuid[]) and "character_id" = $2 and "event_role" = 'actor'`,
        [eventIds, drafts[0].id],
      ),
    ]);
    expect(storedWorldEvents.rows[0]?.count).toBe(eventIds.length);
    expect(subjectLinks.rows[0]?.count).toBe(eventIds.length);

    const indexedObject = experienceContext.references.find((reference: {
      kind: string;
      objectKey: string | null;
      referenceMode: string | null;
    }) => reference.kind === "object" && reference.referenceMode === "entity_instance" && reference.objectKey);
    expect(indexedObject).toBeDefined();
    const objectHistory = await request(testApp)
      .post(`/api/player/lives/${lifeId}/commands`)
      .set(authorize)
      .send({
        protocolVersion: 14,
        commandId: randomUUID(),
        type: "search_world_history",
        target: { kind: "object", objectKey: indexedObject.objectKey },
      })
      .expect(200);
    expect(objectHistory.body).toMatchObject({
      protocolVersion: 14,
      commandType: "search_world_history",
      history: {
        target: { kind: "object", objectKey: indexedObject.objectKey },
        displayName: indexedObject.displayName,
        events: expect.arrayContaining([expect.objectContaining({
          eventId: expect.any(String),
          actorCharacterId: drafts[0].id,
          actorDisplayName: drafts[0].name,
          summary: expect.any(String),
        })]),
      },
    });
    expect(objectHistory.body.history.events.every((event: { summary: string }) =>
      !event.summary.match(/同类|做过一件/))).toBe(true);

    const indexedEntity = await database.pool.query<{ id: string }>(
      'select "id" from "world_entities" where "life_id" = $1 and "instance_key" = $2',
      [lifeId, indexedObject.objectKey],
    );
    const entityId = indexedEntity.rows[0]?.id;
    expect(entityId).toEqual(expect.any(String));
    const ownershipCharacters = [
      seededFirst.body.character,
      seededSecond.body.character,
      randomGenerated.body.character,
    ];
    const roomId = discovered.body.events[0].skeleton.place.roomId as string;
    const latestGeneratedEventMilliseconds = Math.max(...discovered.body.events.map((event: {
      skeleton: { occurredAtWorldTime: string };
    }) => new Date(event.skeleton.occurredAtWorldTime).getTime()));
    const firstOwnershipTime = new Date(latestGeneratedEventMilliseconds + 1_000).toISOString();
    const transferTime = new Date(new Date(firstOwnershipTime).getTime() + 1_000).toISOString();
    const firstOwnership = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/world-events`)
      .set(authorize)
      .send({
        sourceKey: "test.ownership.first",
        actionKey: "object.acquire",
        summary: `${ownershipCharacters[0].name}取得了${indexedObject.displayName}。`,
        actorCharacterId: ownershipCharacters[0].id,
        entityLinks: [{ entityId, role: "possession" }],
        placeLinks: [{ roomId, role: "primary" }],
        occurredAtWorldTime: firstOwnershipTime,
        outcomeKey: "acquired",
        effects: [{
          kind: "ownership_transfer", entityId,
          previousOwnerCharacterId: null, nextOwnerCharacterId: ownershipCharacters[0].id, ownershipKind: "owned",
        }],
      })
      .expect(201);
    expect(firstOwnership.body.event).toMatchObject({ sourceKind: "authored", status: "active" });
    const transfer = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/world-events`)
      .set(authorize)
      .send({
        sourceKey: "test.ownership.transfer",
        actionKey: "object.sell",
        summary: `${ownershipCharacters[0].name}把${indexedObject.displayName}交给了${ownershipCharacters[1].name}。`,
        actorCharacterId: ownershipCharacters[0].id,
        characterLinks: [{ characterId: ownershipCharacters[1].id, role: "recipient" }],
        entityLinks: [{ entityId, role: "trade_good" }],
        placeLinks: [{ roomId, role: "primary" }],
        occurredAtWorldTime: transferTime,
        outcomeKey: "exchanged",
        effects: [{
          kind: "ownership_transfer", entityId,
          previousOwnerCharacterId: ownershipCharacters[0].id, nextOwnerCharacterId: ownershipCharacters[1].id, ownershipKind: "owned",
        }],
      })
      .expect(201);

    const ownershipHistory = await request(testApp)
      .post(`/api/player/lives/${lifeId}/commands`)
      .set(authorize)
      .send({
        protocolVersion: 14,
        commandId: randomUUID(),
        type: "search_world_history",
        target: { kind: "object", objectKey: indexedObject.objectKey },
      })
      .expect(200);
    expect(ownershipHistory.body.history.ownership.slice(-2)).toEqual([
      expect.objectContaining({ ownerCharacterId: ownershipCharacters[0].id, endedAtWorldTime: transferTime }),
      expect.objectContaining({ ownerCharacterId: ownershipCharacters[1].id, endedAtWorldTime: null }),
    ]);

    const characterHistory = await request(testApp)
      .post(`/api/player/lives/${lifeId}/commands`)
      .set(authorize)
      .send({
        protocolVersion: 14,
        commandId: randomUUID(),
        type: "search_world_history",
        target: { kind: "character", characterId: ownershipCharacters[0].id },
      })
      .expect(200);
    expect(characterHistory.body.history.relationships).toContainEqual(expect.objectContaining({
      otherCharacterId: ownershipCharacters[1].id,
      status: "established",
      evidenceKinds: expect.arrayContaining(["ownership_transfer"]),
    }));

    const correction = await request(testApp)
      .put(`/api/player/lives/${lifeId}/developer/world-events/${transfer.body.event.id}`)
      .set(authorize)
      .send({
        reason: "验收纠正买受人",
        replacement: {
          sourceKey: "test.ownership.transfer",
          actionKey: "object.sell",
          summary: `${ownershipCharacters[0].name}把${indexedObject.displayName}交给了${ownershipCharacters[2].name}。`,
          actorCharacterId: ownershipCharacters[0].id,
          characterLinks: [{ characterId: ownershipCharacters[2].id, role: "recipient" }],
          entityLinks: [{ entityId, role: "trade_good" }],
          placeLinks: [{ roomId, role: "primary" }],
          occurredAtWorldTime: transferTime,
          outcomeKey: "exchanged",
          effects: [{
            kind: "ownership_transfer", entityId,
            previousOwnerCharacterId: ownershipCharacters[0].id, nextOwnerCharacterId: ownershipCharacters[2].id, ownershipKind: "owned",
          }],
        },
      })
      .expect(200);
    expect(correction.body.event).toMatchObject({ supersedesEventId: transfer.body.event.id, status: "active" });
    await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/world-events/${correction.body.event.id}/retract`)
      .set(authorize)
      .send({ reason: "验收撤销错误纠正" })
      .expect(200);
    const ownershipAfterRetraction = await database.pool.query<{
      owner_character_id: string;
      ended_at_world_time: Date | null;
    }>(
      `select "owner_character_id", "ended_at_world_time" from "simulation_entity_ownership_periods"
       where "entity_id" = $1 order by "started_at_world_time", "id"`,
      [entityId],
    );
    expect(ownershipAfterRetraction.rows.at(-1)).toMatchObject({
      owner_character_id: ownershipCharacters[0].id,
      ended_at_world_time: null,
    });
    const revisionAudit = await database.pool.query<{ operation: string }>(
      'select "operation" from "simulation_world_event_revisions" where "event_id" = any($1::uuid[]) order by "created_at"',
      [[transfer.body.event.id, correction.body.event.id]],
    );
    expect(revisionAudit.rows.map((row) => row.operation)).toEqual(expect.arrayContaining(["created", "corrected", "retracted"]));

    const rediscovered = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/managed-characters/${drafts[0].id}/discover-facet`)
      .set(authorize)
      .send({ facetKey: "experience.known_events" })
      .expect(200);
    expect(rediscovered.body.facetCreated).toBe(false);
    expect(rediscovered.body.facet).toEqual(discovered.body.facet);
    expect(rediscovered.body.knowledge.observedFacts).toEqual(discovered.body.knowledge.observedFacts);
    expect(rediscovered.body.knowledge.rulesVersion).toBe(7);

    const activated = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/managed-characters/${drafts[1].id}/activate`)
      .set(authorize)
      .send({ position: { xMeters: 6.5, yMeters: 3 }, facingDegrees: 180 })
      .expect(201);
    expect(activated.body).toMatchObject({ created: true, character: { id: drafts[1].id } });
    expect(activated.body.snapshot.runtime.spatialStates).toContainEqual(
      expect.objectContaining({ characterId: drafts[1].id, xMeters: 6.5, yMeters: 3 }),
    );

    const deletableDraftIds = drafts.slice(1).map((character: { id: string }) => character.id);
    const deleted = await request(testApp)
      .post(`/api/player/lives/${lifeId}/developer/managed-characters/batch-delete`)
      .set(authorize)
      .send({ characterIds: deletableDraftIds })
      .expect(200);
    expect(deleted.body).toMatchObject({
      characterIds: deletableDraftIds,
      deleted: true,
    });
    expect(deleted.body.snapshot.runtime.spatialStates).not.toContainEqual(
      expect.objectContaining({ characterId: drafts[1].id }),
    );
    const managedAfterDelete = await request(testApp)
      .get(`/api/player/lives/${lifeId}/developer/managed-characters?offset=0&limit=20`)
      .set(authorize)
      .expect(200);
    expect(managedAfterDelete.body.characters.map((character: { id: string }) => character.id))
      .not.toEqual(expect.arrayContaining(deletableDraftIds));
    expect(managedAfterDelete.body.characters.find((character: { id: string }) =>
      character.id === drafts[0].id)).toMatchObject({ canDelete: false });

    const adjusted = await request(testApp)
      .put(`/api/player/lives/${lifeId}/developer/time`)
      .set(authorize)
      .send({ timeOfDayMinutes: 7 * 60 + 30 })
      .expect(200);
    expect(adjusted.body.clock.selectedTimeScale).toBe(0);

    const settings = await request(testApp).get("/api/player/model-settings").set(authorize).expect(200);
    expect(settings.body.templates.map((item: { key: string }) => item.key)).toEqual(
      expect.arrayContaining(["openai", "deepseek", "zhipu", "minimax", "custom", "codex-subscription"]),
    );
    const integrationApiKey = ["integration", "secret", "must", "never", "return"].join("-");
    const configured = await request(testApp)
      .put("/api/player/model-configuration")
      .set(authorize)
      .send({
        name: "本机 OpenAI 兼容模型",
        providerType: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: integrationApiKey,
        model: "gpt-test",
        timeoutMilliseconds: 120_000,
        reasoningEffort: null,
      })
      .expect(200);
    expect(JSON.stringify(configured.body)).not.toContain(integrationApiKey);
    expect(configured.body.settings.presets.at(-1)).toMatchObject({ hasApiKey: true, model: "gpt-test" });
    expect(configured.body.settings.runtimeByPipeline.character_reply.model).toBe("gpt-test");
    expect(configured.body.settings.runtimeByPipeline.action_translator.model).toBe("gpt-test");
    await manager.deletePreset(configured.body.settings.presets.at(-1).id as string);
    manager.close();
  });

  it("千人人口池以最小底稿原子写入、精确安插特殊人物并可幂等重放", async () => {
    const created = await request(app()).post("/api/developer/lives").send({
      ...lifeInput(),
      lifeName: "千人人口池验收人生",
    }).expect(201);
    const lifeId = created.body.life.id as string;
    const specification = {
      idempotencyKey: "integration-castle-craftspeople-v1",
      batchSeed: "integration-castle-craftspeople-seed",
      count: 1000,
      publicRoleKey: "craftsperson" as const,
      firstFacetKey: "experience.known_events" as const,
      anchorDomainKeys: [],
      ageRange: { minimumYears: 18, maximumYears: 70 },
      specialGroups: [{
        count: 1,
        covertRoleKey: "assassin" as const,
        publicRoleKey: "craftsperson" as const,
        anchorDomainKeys: ["activity.violence_exposure" as const],
      }],
    };
    const service = new CharacterBatchGenerationService(database.db);
    const startedAt = performance.now();
    const generated = await service.generate(lifeId, specification);
    const elapsedMilliseconds = performance.now() - startedAt;

    expect(generated.created).toBe(true);
    expect(generated.batch.characterIds).toHaveLength(1000);
    expect(generated.specialCounts).toEqual({ assassin: 1 });
    expect(elapsedMilliseconds).toBeLessThan(15_000);

    const counts = await database.pool.query<{
      characters: string;
      anchors: string;
      facets: string;
      profiles: string;
      senses: string;
      skills: string;
      tendencies: string;
      body_parts: string;
      assassins: string;
    }>(`
      select
        count(distinct c.id)::text as characters,
        count(distinct a.character_id)::text as anchors,
        count(distinct f.character_id)::text as facets,
        count(distinct p.character_id)::text as profiles,
        count(distinct se.character_id)::text as senses,
        count(distinct sk.character_id)::text as skills,
        count(distinct dt.character_id)::text as tendencies,
        count(distinct bp.character_id)::text as body_parts,
        count(distinct case when a.private_tags @> '["assassin"]'::jsonb then a.character_id end)::text as assassins
      from simulation_character_generation_anchors a
      join simulation_characters c on c.id = a.character_id
      left join simulation_character_facets f on f.character_id = a.character_id
      left join simulation_character_profiles p on p.character_id = a.character_id
      left join simulation_character_senses se on se.character_id = a.character_id
      left join simulation_character_skills sk on sk.character_id = a.character_id
      left join simulation_character_decision_tendencies dt on dt.character_id = a.character_id
      left join simulation_character_body_parts bp on bp.character_id = a.character_id
      where a.batch_id = $1
    `, [generated.batch.id]);
    expect(counts.rows[0]).toEqual({
      characters: "1000",
      anchors: "1000",
      facets: "0",
      profiles: "0",
      senses: "0",
      skills: "0",
      tendencies: "0",
      body_parts: "0",
      assassins: "1",
    });

    const observerCharacterId = created.body.characters[0].identity.id as string;
    const targetCharacterId = generated.batch.characterIds[0]!;
    const worldTime = created.body.clock.worldTime as string;
    const occupation = await new CharacterFacetMaterializer(database.db).materializeOccupation({
      lifeId,
      characterId: targetCharacterId,
      worldTime,
      materializedBy: "simulation",
    });
    expect(occupation.record.payload).toMatchObject({
      occupationKey: "public_role_craftsperson",
      displayName: "匠人",
      correlationNotes: expect.arrayContaining(["身份只说明技能相关，不保证技能水平高"]),
    });
    const constructionSkill = await new SkillFacetMaterializer(database.db).materialize({
      lifeId,
      characterId: targetCharacterId,
      skillKey: "construction",
      worldTime,
      materializedBy: "simulation",
    });
    expect(constructionSkill.created).toBe(true);
    expect(constructionSkill.skill).toMatchObject({
      characterId: targetCharacterId,
      skillKey: "construction",
      level: expect.any(Number),
    });
    const draftStillHasNoProfile = await database.pool.query<{ count: string }>(`
      select count(*)::text as count
      from simulation_character_profiles
      where character_id = $1
    `, [targetCharacterId]);
    expect(draftStillHasNoProfile.rows[0]?.count).toBe("0");
    const draftExperienceFacets = await database.pool.query<{ count: string }>(`
      select count(*)::text as count
      from simulation_character_facets
      where character_id = $1
        and facet_key = 'experience.known_events'
    `, [targetCharacterId]);
    expect(draftExperienceFacets.rows[0]?.count).toBe("0");
    const discovery = new CharacterFacetDiscoveryService(database.db);
    const experience = await discovery.discover({
      lifeId,
      observerCharacterId,
      targetCharacterId,
      worldTime,
      sourceKind: "developer_probe",
      sourceReference: "developer:integration-experience",
      facetKey: "experience.known_events",
    });
    expect(experience.facetCreated).toBe(true);
    expect(experience.knowledge).toMatchObject({
      targetCharacterId,
      sourceKinds: ["developer_probe"],
    });
    expect(experience.knowledge.sourceReferences[0]).toBe("developer:integration-experience");
    expect(experience.knowledge.sourceReferences.slice(1)).toEqual(
      experience.events.map((event) => `world_event:${event.id}`),
    );
    expect(experience.knowledge.observedFacts).toHaveLength(experience.events.length);
    expect(experience.knowledge.observedFacts.join(" ")).toContain("基础房间");
    expect(experience.knowledge.observedFacts.join(" ")).not.toMatch(/记录|听说|提起|记得|透露/);
    expect(experience.events.length).toBeGreaterThanOrEqual(3);
    expect(experience.events.length).toBeLessThanOrEqual(5);
    expect(new Set(experience.events.map((event) => event.signature)).size).toBe(experience.events.length);
    expect(experience.events[0]).toMatchObject({
      lifeId,
      subjectCharacterId: targetCharacterId,
      skeleton: {
        place: { roomId: created.body.room.id, displayName: "基础房间" },
        narrativeExpansion: { status: "not_requested", contractVersion: 1 },
      },
    });

    const activation = new CharacterDraftActivationService(database.db, simulationRuntime);
    const activated = await activation.activate({
      lifeId,
      characterId: targetCharacterId,
      xMeters: 3.5,
      yMeters: 5.5,
      facingDegrees: 180,
    });
    expect(activated).toMatchObject({ created: true, character: { id: targetCharacterId } });
    expect(await new CharacterGenerationRepository(database.db).findAnchor(targetCharacterId))
      .toMatchObject({ foundationState: "active", firstFacetKey: "experience.known_events" });
    const activatedState = (await new CharacterStateRepository(database.db).findByCharacterIds([targetCharacterId]))
      .get(targetCharacterId);
    expect(activatedState).toMatchObject({
      profile: { appearance: { version: 2 } },
      spatial: { xMeters: 3.5, yMeters: 5.5 },
      skills: expect.arrayContaining([expect.objectContaining({ skillKey: "construction" })]),
    });
    const replayedActivation = await activation.activate({
      lifeId,
      characterId: targetCharacterId,
      xMeters: 1,
      yMeters: 1,
      facingDegrees: 0,
    });
    expect(replayedActivation.created).toBe(false);
    expect((await new CharacterSpatialRepository(database.db).findByCharacterId(targetCharacterId)))
      .toMatchObject({ xMeters: 3.5, yMeters: 5.5 });

    const replayed = await service.generate(lifeId, specification);
    expect(replayed).toMatchObject({
      created: false,
      specialCounts: { assassin: 1 },
      batch: { id: generated.batch.id, characterIds: generated.batch.characterIds },
    });
    await expect(service.generate(lifeId, { ...specification, count: 999 }))
      .rejects.toMatchObject({ kind: "conflict" });

    const agentRegistry = createWorldAgentToolRegistry(database.db);
    expect(resolveWorldAgentToolSupply(agentRegistry)).toMatchObject({
      activeTools: ["generateCharactersBatch"],
      diagnostics: [],
    });
    const agentToolResult = await agentRegistry.execute("generateCharactersBatch", {
      ...specification,
      idempotencyKey: "agent-tool-craftspeople-100",
      batchSeed: "agent-tool-craftspeople-seed-100",
      count: 100,
      specialGroups: [],
    }, {
      lifeId,
      turnId: "world-agent-integration-turn",
    });
    expect(agentToolResult).toMatchObject({
      status: "success",
      details: {
        created: true,
        count: 100,
        foundationState: "draft",
        publicRoleKey: "craftsperson",
        modelCalls: 0,
        turnId: "world-agent-integration-turn",
      },
    });
    expect(await new CharacterGenerationRepository(database.db).findBatch(
      lifeId,
      "agent-tool-craftspeople-100",
    )).toMatchObject({ characterIds: expect.any(Array) });
  }, 30_000);

  it("在开发者网页链路保存 Codex 订阅桥预设并绑定模型用途", async () => {
    const config = createConfig();
    const manager = new ModelRuntimeManager(database.db, config);
    await manager.initialize();
    const testApp = createHttpApp({
      config,
      database,
      simulationRuntime,
      modelGateway: manager,
      modelRuntimeSettings: manager,
    });

    const initial = await request(testApp).get("/api/developer/model-settings").expect(200);
    expect(initial.body.presets).toEqual([]);
    expect(initial.body.runtimeByPipeline.character_reply.available).toBe(false);

    const saved = await request(testApp).put("/api/developer/model-presets").send({
      name: "Codex 本机订阅",
      providerType: "codex-subscription",
      baseUrl: null,
      model: "default",
      timeoutMilliseconds: 120_000,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const presetId = saved.body.presets[0]?.id as string;
    expect(presetId).toEqual(expect.any(String));
    expect(saved.body.presets[0]).toMatchObject({ hasApiKey: false, providerType: "codex-subscription" });

    const bound = await request(testApp).put("/api/developer/model-usages/character_reply").send({
      presetId,
      model: "gpt-5.4",
      reasoningEffort: "high",
    }).expect(200);
    expect(bound.body.runtimeByPipeline.character_reply).toMatchObject({
      available: true,
      provider: "codex-subscription",
      model: "gpt-5.4",
      presetId,
    });

    await request(testApp).delete(`/api/developer/model-presets/${presetId}`).expect(200);
    const afterDelete = await request(testApp).get("/api/developer/model-settings").expect(200);
    expect(afterDelete.body.runtimeByPipeline.character_reply.available).toBe(false);
    manager.close();
  });

  it("按请求用途独立选择模型可用性并记录对应供应商元数据", async () => {
    const gateway = new PipelineAwareModelGateway();
    const testApp = app(true, gateway);
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;

    const translated = await request(testApp).post(`/api/lives/${lifeId}/conversation/entries`).send({
      entryType: "direct_command",
      actorId: playerId,
      idempotencyKey: "independent-translator-pipeline",
      content: "请做一个翻译器才能识别的动作",
    }).expect(201);

    expect(gateway.requests).toHaveLength(1);
    expect(gateway.requests[0]?.pipeline).toBe("action_translator");
    expect(translated.body.turn).toMatchObject({ status: "action_started", actionId: expect.any(String) });
    expect(translated.body.snapshot.modelCalls.at(-1)).toMatchObject({
      pipeline: "action_translator",
      provider: "translator-provider",
      model: "translator-model",
      status: "succeeded",
    });
  });

  it("reports liveness and PostgreSQL readiness with request identifiers", async () => {
    const testApp = app();

    const health = await request(testApp).get("/api/health").expect(200);
    expect(health.body).toMatchObject({ status: "ok", service: "one-life" });
    expect(health.body.requestId).toMatch(/^[0-9a-f-]{36}$/);

    const ready = await request(testApp).get("/api/ready").expect(200);
    expect(ready.body).toMatchObject({ status: "ready", database: "postgresql" });
    expect(ready.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("并发创建同一幂等回合时返回同一条记录", async () => {
    const created = await request(app()).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const actorId = created.body.characters[0].identity.id as string;
    const repository = new ConversationRepository(database.db);
    const thread = await repository.ensureThread(lifeId);
    const input = {
      conversationId: thread.id,
      lifeId,
      idempotencyKey: "concurrent-turn-create",
      entryType: "direct_command" as const,
      actorId,
      requestContent: "/wait 1",
      requestPayload: { entryType: "direct_command", actorId, idempotencyKey: "concurrent-turn-create", content: "/wait 1" },
    };

    const [first, second] = await Promise.all([
      repository.createTurn({ ...input, id: randomUUID() }),
      repository.createTurn({ ...input, id: randomUUID() }),
    ]);
    expect(second.id).toBe(first.id);
    const count = await database.pool.query<{ count: string }>(
      "select count(*)::text as count from conversation_turns where life_id = $1 and idempotency_key = $2",
      [lifeId, input.idempotencyKey],
    );
    expect(count.rows[0]?.count).toBe("1");
  });

  it("重试遗留 processing 回合会续跑，处理异常则落为可恢复的终态", async () => {
    const testApp = app();
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    const repository = new ConversationRepository(database.db);
    const thread = await repository.ensureThread(lifeId);
    const recoverableInput = {
      entryType: "map_click" as const,
      actorId: playerId,
      idempotencyKey: "recover-processing-turn",
      mode: "walk" as const,
      effort: "normal" as const,
      target: { xMeters: 2.2, yMeters: 1.5 },
      waypoints: [],
    };
    const stranded = await repository.createTurn({
      conversationId: thread.id,
      lifeId,
      idempotencyKey: recoverableInput.idempotencyKey,
      entryType: recoverableInput.entryType,
      actorId: playerId,
      requestPayload: recoverableInput,
    });
    expect(stranded.status).toBe("processing");

    const resumed = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send(recoverableInput)
      .expect(201);
    expect(resumed.body.turn).toMatchObject({ id: stranded.id, status: "action_started", actionId: expect.any(String) });

    await request(testApp).post(`/api/lives/${lifeId}/actions`).send({
      actorId: playerId,
      idempotencyKey: "hold-voice-for-turn-failure",
      actionKey: "development_channel_hold",
      occupiedChannels: { voice: 1 },
      durationWorldSeconds: 20,
      input: {},
    }).expect(201);
    const rejectedInput = {
      entryType: "map_speech" as const,
      actorId: playerId,
      idempotencyKey: "terminalize-processing-failure",
      content: "当前说话通道冲突。",
      volume: "normal" as const,
      targetCharacterId: null,
    };
    await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send(rejectedInput)
      .expect(409);
    const afterFailure = await request(testApp).get(`/api/lives/${lifeId}/conversation`).expect(200);
    const rejectedTurn = afterFailure.body.turns.find((turn: { idempotencyKey: string }) =>
      turn.idempotencyKey === rejectedInput.idempotencyKey);
    expect(rejectedTurn).toMatchObject({ status: "rejected", errorCode: "TURN_PROCESSING_FAILED" });

    const retried = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send(rejectedInput)
      .expect(201);
    expect(retried.body.turn).toMatchObject({ id: rejectedTurn.id, status: "rejected" });
  });

  it("runs the migration twice without changing the formal schema", async () => {
    await expect(migrateDatabase(database.db)).resolves.toBeUndefined();

    const migrationRows = await database.pool.query<{ count: string }>(
      "select count(*)::text as count from drizzle.__drizzle_migrations",
    );
    expect(migrationRows.rows[0]?.count).toBe("33");
    const removedLegacyObjectStateTable = await database.pool.query<{ count: string }>(`
      select count(*)::text as count
      from information_schema.tables
      where table_schema = 'public'
        and table_name = 'simulation_scene_object_states'
    `);
    expect(removedLegacyObjectStateTable.rows[0]?.count).toBe("0");
    const definitions = await database.pool.query<{ definition_key: string; definition_version: number }>(`
      select definition_key, definition_version
      from world_entity_definitions
      where (definition_key, definition_version) in (
        ('core.character_subject', 3),
        ('first_room.alarm_source', 1),
        ('first_room.cabinet', 5),
        ('first_room.mechanism', 1),
        ('first_room.small_ring', 5),
        ('first_room.worn_jacket', 2),
        ('first_room.small_backpack', 2)
      )
      order by definition_key
    `);
    expect(definitions.rows).toHaveLength(7);
    const containerCapacities = await database.pool.query<{ count: string }>(`
      select count(*)::text as count
      from world_entity_definitions
      where (definition_key, definition_version) in (
        ('first_room.cabinet', 5),
        ('first_room.worn_jacket', 2),
        ('first_room.small_backpack', 2)
      )
      and (data #>> '{components,container,slots,0,maximumItemMassKilograms}') is not null
      and (data #>> '{components,container,slots,0,maximumItemLongestEdgeMeters}') is not null
    `);
    expect(containerCapacities.rows[0]?.count).toBe("3");
    const duplicatedCharacterLocations = await database.pool.query<{ count: string }>(`
      select count(*)::text as count
      from world_entity_character_bindings binding
      join world_entity_locations location on location.entity_id = binding.entity_id
    `);
    expect(duplicatedCharacterLocations.rows[0]?.count).toBe("0");
    const heldMigrationSql = readFileSync(resolve(
      process.cwd(), "server/infrastructure/db/migrations/0016_character_subjects_and_small_item_locations.sql",
    ), "utf8");
    expect(heldMigrationSql).toContain("legacy_held_without_hand_slot_v1");
    expect(heldMigrationSql).toContain("旧结构只保存持有人，没有保存左右手；迁移选择右手并保留显式审计");
  });

  it("returns protocol errors instead of accepting an invalid life", async () => {
    const testApp = app();

    const response = await request(testApp)
      .post("/api/developer/lives")
      .send({ lifeName: "", characterName: "", sexAtBirth: "unknown" })
      .expect(400);

    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(response.body.error.requestId).toMatch(/^[0-9a-f-]{36}$/);

    const missingStartingAge = lifeInput();
    const { startingAgeYears: _omitted, ...characterWithoutAge } = missingStartingAge.characters[0]!;
    await request(testApp)
      .post("/api/developer/lives")
      .send({ ...missingStartingAge, characters: [characterWithoutAge, missingStartingAge.characters[1]] })
      .expect(400);
  });

  it("在写入前拒绝跨人生父级、槽位超容和容器父链成环", async () => {
    const first = await request(app()).post("/api/developer/lives")
      .send({ ...lifeInput(), lifeName: "Location 约束人生 A" }).expect(201);
    const second = await request(app()).post("/api/developer/lives")
      .send({ ...lifeInput(), lifeName: "Location 约束人生 B" }).expect(201);
    const lifeId = first.body.life.id as string;
    const roomId = first.body.room.id as string;
    const playerId = first.body.characters[0].identity.id as string;
    const otherPlayerId = second.body.characters[0].identity.id as string;
    const runtime = await simulationRuntime.getSnapshot(lifeId);
    const ring = runtime.objectStates.find((state) => state.objectKey === "small_ring")!;
    const backpack = runtime.objectStates.find((state) => state.objectKey === "small_backpack")!;
    const jacket = runtime.objectStates.find((state) => state.objectKey === "worn_jacket")!;
    const box = runtime.objectStates.find((state) => state.objectKey === "movable_box")!;
    const repository = new WorldEntityRepository(database.db);

    await expect(repository.saveProjectedStates([{
      ...ring,
      locationProjection: {
        kind: "in_entity", parentCharacterId: otherPlayerId, relation: "held", slotKey: "right_hand",
      },
    }])).rejects.toThrow(/不属于当前人生/);
    await expect(repository.saveProjectedStates([
      {
        ...ring,
        locationProjection: { kind: "in_entity", parentCharacterId: playerId, relation: "held", slotKey: "right_hand" },
      },
      {
        ...backpack,
        locationProjection: { kind: "in_entity", parentCharacterId: playerId, relation: "held", slotKey: "right_hand" },
      },
    ])).rejects.toThrow(/目标槽位已满/);
    await expect(repository.saveProjectedStates([{
      ...backpack,
      locationProjection: {
        kind: "in_entity", parentCharacterId: playerId, relation: "held", slotKey: "both_hands",
      },
    }])).rejects.toThrow(/抓握方式.*手部槽位.*不匹配/);
    await expect(repository.saveProjectedStates([
      {
        ...ring,
        locationProjection: { kind: "in_entity", parentCharacterId: playerId, relation: "held", slotKey: "left_hand" },
      },
      {
        ...box,
        locationProjection: { kind: "in_entity", parentCharacterId: playerId, relation: "held", slotKey: "both_hands" },
      },
    ])).rejects.toThrow(/角色身体资源冲突.*(?:left_hand.*both_hands|both_hands.*left_hand)/);
    await expect(repository.saveProjectedStates([
      {
        ...backpack,
        locationProjection: {
          kind: "in_entity", parentObjectKey: "worn_jacket", relation: "contained", slotKey: "right_pocket",
        },
      },
      {
        ...jacket,
        locationProjection: {
          kind: "in_entity", parentObjectKey: "small_backpack", relation: "contained", slotKey: "main_compartment",
        },
      },
    ])).rejects.toThrow(/父链形成环/);

    const unchanged = await database.pool.query<{ instance_key: string; kind: string; parent_key: string | null }>(`
      select child.instance_key, location.kind, parent.instance_key as parent_key
      from world_entities child
      join world_entity_locations location on location.entity_id = child.id
      left join world_entities parent on parent.id = location.parent_entity_id
      where child.life_id = $1 and child.instance_key in ('small_ring', 'small_backpack', 'worn_jacket')
      order by child.instance_key
    `, [lifeId]);
    expect(unchanged.rows).toEqual([
      { instance_key: "small_backpack", kind: "in_space", parent_key: null },
      { instance_key: "small_ring", kind: "in_space", parent_key: null },
      { instance_key: "worn_jacket", kind: "in_entity", parent_key: `character_${playerId.replaceAll("-", "")}` },
    ]);

    const movedBox = {
      ...box,
      position: { xMeters: box.position.xMeters + 0.5, yMeters: box.position.yMeters },
      stateVersion: box.stateVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    await repository.saveProjectedStates([movedBox]);
    const [boxVersion] = (await database.pool.query<{ location_version: number; revision: number }>(`
      select location.location_version, entity.revision
      from world_entities entity
      join world_entity_locations location on location.entity_id = entity.id
      where entity.life_id = $1 and entity.instance_key = 'movable_box'
    `, [lifeId])).rows;
    expect(boxVersion).toEqual({ location_version: 1, revision: box.stateVersion + 1 });
    await expect(repository.saveProjectedStates([{ ...box, updatedAt: new Date().toISOString() }]))
      .rejects.toThrow(/状态版本已过期/);
    expect(roomId).toBe(ring.roomId);
  });

  it("用乐观版本迁移实体生命周期，并保证休眠子树不会残留活动后代", async () => {
    const created = await request(app()).post("/api/developer/lives")
      .send({ ...lifeInput(), lifeName: "实体生命周期人生" }).expect(201);
    const lifeId = created.body.life.id as string;
    const roomId = created.body.room.id as string;
    const repository = new WorldEntityRepository(database.db);
    const rows = await database.pool.query<{ id: string; instance_key: string; revision: number }>(`
      select id, instance_key, revision from world_entities
      where life_id = $1 and instance_key in ('cabinet', 'paper_note')
      order by instance_key
    `, [lifeId]);
    const cabinet = rows.rows.find((row) => row.instance_key === "cabinet")!;
    const note = rows.rows.find((row) => row.instance_key === "paper_note")!;

    const dormant = await repository.transitionLifecycle(lifeId, cabinet.id, cabinet.revision, "dormant");
    expect(dormant).toMatchObject({ lifecycle: "dormant", revision: cabinet.revision + 1 });
    expect((await repository.findRoomProjectedStates(roomId)).map((state) => state.objectKey))
      .not.toEqual(expect.arrayContaining(["cabinet", "paper_note"]));
    const dormantRows = await database.pool.query<{ instance_key: string; lifecycle: string; revision: number }>(`
      select instance_key, lifecycle, revision from world_entities
      where id in ($1, $2) order by instance_key
    `, [cabinet.id, note.id]);
    expect(dormantRows.rows.map((row) => [row.instance_key, row.lifecycle])).toEqual([
      ["cabinet", "dormant"], ["paper_note", "dormant"],
    ]);

    const activeCabinet = await repository.transitionLifecycle(lifeId, cabinet.id, dormant.revision, "active");
    const dormantNote = dormantRows.rows.find((row) => row.instance_key === "paper_note")!;
    await repository.transitionLifecycle(lifeId, note.id, dormantNote.revision, "active");
    expect((await repository.findRoomProjectedStates(roomId)).map((state) => state.objectKey))
      .toEqual(expect.arrayContaining(["cabinet", "paper_note"]));
    const destroyed = await repository.transitionLifecycle(lifeId, cabinet.id, activeCabinet.revision, "destroyed");
    expect(destroyed.lifecycle).toBe("destroyed");
    await expect(repository.transitionLifecycle(lifeId, cabinet.id, destroyed.revision, "active"))
      .rejects.toThrow(/已销毁/);
  });

  it("persists the developer identity, life, protagonist and room across a database reconnect", async () => {
    const testApp = app();
    await request(testApp)
      .get("/api/developer/session")
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          id: "00000000-0000-4000-8000-000000000001",
          displayName: "第一批验收开发者",
          kind: "developer",
        });
      });

    const created = await request(testApp)
      .post("/api/developer/lives")
      .send(lifeInput())
      .expect(201);
    const snapshot = created.body as DevelopmentLifeSnapshot;

    expect(snapshot.characters).toHaveLength(2);
    expect(snapshot.life.protagonistCharacterId).toBe(snapshot.characters[0]?.identity.id);
    expect(snapshot.characters.map((character) => character.identity.lifeId)).toEqual([snapshot.life.id, snapshot.life.id]);
    expect(snapshot.characters.map((character) => character.control.controlMode)).toEqual(["player_direct", "autonomous"]);
    for (const character of snapshot.characters) {
      const birthAt = new Date(character.identity.birthAt);
      const worldTime = new Date(snapshot.clock.worldTime);
      expect(worldTime.getUTCFullYear() - birthAt.getUTCFullYear()).toBe(18);
      expect([birthAt.getUTCMonth(), birthAt.getUTCDate()]).toEqual([worldTime.getUTCMonth(), worldTime.getUTCDate()]);
    }
    expect(snapshot.characters.every((character) => character.skills.length === 58)).toBe(true);
    expect(snapshot.characters.every((character) => character.decisionTendencies.length === 6)).toBe(true);
    expect(snapshot.characters[0]?.spatial).toMatchObject({ xMeters: 1.5, yMeters: 1.5, facingDegrees: 45 });
    expect(snapshot.characters[1]?.spatial).toMatchObject({ xMeters: 8.2, yMeters: 6.8, facingDegrees: 225 });
    expect(snapshot.characters[1]?.bodyConditions).toEqual([
      expect.objectContaining({ conditionKey: "fracture", severity: 60 }),
    ]);
    expect(snapshot.characters[1]?.bodyCapabilities.find((item) => item.key === "left_leg_support")?.status).toBe("impaired");
    expect(snapshot.room.geometry.bounds).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 });
    expect(snapshot.room.geometry.areaSquareMeters).toBe(100);
    expect(snapshot.scene).toMatchObject({
      roomId: snapshot.room.id,
      sceneKey: "first_room_handcrafted",
      sceneVersion: 3,
      navigationRulesVersion: 1,
    });
    expect(snapshot.clock).toMatchObject({
      lifeId: snapshot.life.id,
      selectedTimeScale: 1,
      autoPauseDuringInteraction: false,
      fixedStepMilliseconds: 100,
      rulesVersion: 1,
    });

    const navigation = await request(testApp)
      .get(`/api/lives/${snapshot.life.id}/rooms/${snapshot.room.id}/navigation`)
      .expect(200);
    expect(navigation.body).toMatchObject({
      roomId: snapshot.room.id,
      cellSizeMeters: 0.1,
      columns: 100,
      rows: 100,
      sourceSceneVersion: 3,
      rulesVersion: 1,
    });
    expect(navigation.body.cells).toHaveLength(10_000);

    await simulationRuntime.stop();
    await database.close();
    database = createDatabaseRuntime(postgres.connectionString);
    simulationRuntime = new SimulationRuntimeCoordinator(database.db);
    const restartedApp = app();

    const savedLives = await request(restartedApp).get("/api/developer/lives").expect(200);
    const rediscovered = savedLives.body.find((life: { name: string }) => life.name === snapshot.life.name);
    expect(rediscovered).toMatchObject({ id: snapshot.life.id, protagonistCharacterId: snapshot.life.protagonistCharacterId });
    const loaded = await request(restartedApp)
      .get(`/api/lives/${rediscovered.id}`)
      .expect(200);
    expect(loaded.body).toEqual(snapshot);

    const tableCounts = await database.pool.query<{ characters: string; controls: string }>(
      `select
        (select count(*)::text from simulation_characters where life_id = $1) as characters,
        (select count(*)::text from simulation_character_controls where life_id = $1) as controls`,
      [snapshot.life.id],
    );
    expect(tableCounts.rows[0]).toEqual({ characters: "2", controls: "2" });
  });

  it("does not expose developer identity routes when the capability is disabled", async () => {
    const testApp = app(false);

    const response = await request(testApp).get("/api/developer/session").expect(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("advances a connected world in fixed steps, separates pause modes and persists running actions", async () => {
    const testApp = app();
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const actorId = created.body.characters[0].identity.id as string;
    const initialWorldTime = created.body.clock.worldTime as string;

    await request(testApp).post(`/api/lives/${lifeId}/runtime/connect`).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 0 }).expect(200);
    const started = await request(testApp).post(`/api/lives/${lifeId}/actions`).send({
      actorId,
      idempotencyKey: "fixed-step-action",
      actionKey: "development_channel_hold",
      occupiedChannels: { locomotion: 0.8, attention: 0.2 },
      durationWorldSeconds: 2,
      input: {},
    }).expect(201);
    const duplicate = await request(testApp).post(`/api/lives/${lifeId}/actions`).send({
      actorId,
      idempotencyKey: "fixed-step-action",
      actionKey: "development_channel_hold",
      occupiedChannels: { locomotion: 0.8, attention: 0.2 },
      durationWorldSeconds: 2,
      input: {},
    }).expect(201);
    expect(duplicate.body.id).toBe(started.body.id);

    let runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.clock.worldTime).toBe(initialWorldTime);
    expect(runtime.actions[0]?.progress).toBe(0);

    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 0.5 }).expect(200);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(new Date(runtime.clock.worldTime).getTime() - new Date(initialWorldTime).getTime()).toBe(500);
    expect(runtime.actions[0]?.progress).toBeCloseTo(0.25, 8);

    await request(testApp).put(`/api/lives/${lifeId}/clock/automatic-pause`).send({ reason: "model_generation", active: true }).expect(200);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.clock.effectiveTimeScale).toBe(0.5);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ autoPauseDuringInteraction: true }).expect(200);
    const pausedAt = runtime.clock.worldTime;
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.clock.effectiveTimeScale).toBe(0);
    expect(runtime.clock.worldTime).toBe(pausedAt);

    await request(testApp).put(`/api/lives/${lifeId}/clock/automatic-pause`).send({ reason: "model_generation", active: false }).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 2 }).expect(200);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions[0]).toMatchObject({ status: "completed", progress: 1 });

    await request(testApp).post(`/api/lives/${lifeId}/actions`).send({
      actorId, idempotencyKey: "voice-parallel", actionKey: "development_channel_hold",
      occupiedChannels: { voice: 1, attention: 0.2 }, durationWorldSeconds: 20, input: {},
    }).expect(201);
    await request(testApp).post(`/api/lives/${lifeId}/actions`).send({
      actorId, idempotencyKey: "hands-one", actionKey: "development_channel_hold",
      occupiedChannels: { hands: 1, attention: 0.6 }, durationWorldSeconds: 20, input: {},
    }).expect(201);
    const conflict = await request(testApp).post(`/api/lives/${lifeId}/actions`).send({
      actorId, idempotencyKey: "hands-two", actionKey: "development_channel_hold",
      occupiedChannels: { hands: 0.1 }, durationWorldSeconds: 20, input: {},
    }).expect(409);
    expect(conflict.body.error).toMatchObject({ code: "CONFLICT", details: { channel: "hands" } });

    await simulationRuntime.disconnect(lifeId);
    simulationRuntime = new SimulationRuntimeCoordinator(database.db);
    const restored = await simulationRuntime.getSnapshot(lifeId);
    expect(restored.connected).toBe(false);
    expect(restored.actions.find((action) => action.id === started.body.id)).toMatchObject({ status: "completed", progress: 1 });
  });

  it("keeps the development heartbeat lightweight and returns an active projection only after change", async () => {
    const testApp = app();
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const actorId = created.body.characters[0].identity.id as string;

    await request(testApp).post(`/api/lives/${lifeId}/runtime/connect`).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 0 }).expect(200);

    const initial = await request(testApp)
      .post(`/api/lives/${lifeId}/runtime/heartbeat?projectionVersion=0`)
      .expect(200);
    expect(initial.body).toMatchObject({ connected: true, projectionVersion: 1, activeActionSetVersion: 1 });
    expect(initial.body.projection).not.toBeNull();

    const unchanged = await request(testApp)
      .post(`/api/lives/${lifeId}/runtime/heartbeat?projectionVersion=${initial.body.projectionVersion}`)
      .expect(200);
    expect(unchanged.body.projection).toBeNull();
    expect(unchanged.body).not.toHaveProperty("actions");
    expect(unchanged.body).not.toHaveProperty("objectStates");

    await request(testApp).post(`/api/lives/${lifeId}/actions`).send({
      actorId,
      idempotencyKey: "heartbeat-active-projection",
      actionKey: "development_channel_hold",
      occupiedChannels: { attention: 0.2 },
      durationWorldSeconds: 2,
      input: {},
    }).expect(201);
    const changed = await request(testApp)
      .post(`/api/lives/${lifeId}/runtime/heartbeat?projectionVersion=${initial.body.projectionVersion}`)
      .expect(200);
    expect(changed.body.projectionVersion).toBeGreaterThan(initial.body.projectionVersion);
    expect(changed.body.activeActionSetVersion).toBeGreaterThan(initial.body.activeActionSetVersion);
    expect(changed.body.projection.actions).toHaveLength(1);
  });

  it("超时心跳先丢弃离线间隔，再从当前心跳继续推进", async () => {
    const created = await request(app()).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const initialWorldTime = created.body.clock.worldTime as string;
    let now = 1_000_000;
    const controlledRuntime = new SimulationRuntimeCoordinator(database.db, {
      nowMilliseconds: () => now,
      heartbeatTimeoutMilliseconds: 5_000,
    });

    await controlledRuntime.connect(lifeId);
    now += 6_000;
    const reconnected = await controlledRuntime.heartbeat(lifeId);
    expect(reconnected.connected).toBe(true);
    expect(reconnected.clock.worldTime).toBe(initialWorldTime);

    now += 100;
    const advanced = await controlledRuntime.heartbeat(lifeId);
    expect(new Date(advanced.clock.worldTime).getTime() - new Date(initialWorldTime).getTime()).toBe(100);
    await controlledRuntime.disconnect(lifeId);
  });

  it("从实时人物与物件状态规划新路径和导航，不回退到未检查点的数据库状态", async () => {
    const created = await request(app()).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const roomId = created.body.room.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    let now = 2_000_000;
    const controlledRuntime = new SimulationRuntimeCoordinator(database.db, {
      nowMilliseconds: () => now,
      heartbeatTimeoutMilliseconds: 60_000,
      checkpointIntervalMilliseconds: 60_000,
      maxStepsPerTick: 1_000,
    });
    const controlledApp = createHttpApp({
      config: createConfig(),
      database,
      simulationRuntime: controlledRuntime,
    });

    await controlledRuntime.connect(lifeId);
    await request(controlledApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "live-origin-first-move",
      mode: "walk",
      effort: "maximum",
      target: { xMeters: 1.9, yMeters: 1.5 },
    }).expect(201);
    now += 500;
    const afterFirstMove = await controlledRuntime.heartbeat(lifeId);
    const livePosition = afterFirstMove.spatialStates.find((item) => item.characterId === playerId)!;
    expect(livePosition).toMatchObject({ xMeters: 1.9, yMeters: 1.5 });

    const secondMove = await request(controlledApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "live-origin-second-move",
      mode: "walk",
      effort: "maximum",
      target: { xMeters: 2.4, yMeters: 1.5 },
    }).expect(201);
    const secondPath = (await controlledRuntime.getSnapshot(lifeId)).movementPaths
      .find((item) => item.id === secondMove.body.pathId);
    expect(secondPath?.start).toEqual({ xMeters: 1.9, yMeters: 1.5 });

    now += 1_000;
    await controlledRuntime.heartbeat(lifeId);
    await request(controlledApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "move-near-box-without-checkpoint",
      mode: "walk",
      effort: "maximum",
      target: { xMeters: 6.5, yMeters: 2.2 },
    }).expect(201);
    now += 20_000;
    await controlledRuntime.heartbeat(lifeId);
    const dragWithoutCheckpoint = await request(controlledApp).post(`/api/lives/${lifeId}/object-movements`).send({
      actorId: playerId,
      idempotencyKey: "drag-box-without-checkpoint",
      objectKey: "movable_box",
      effort: "normal",
      target: { xMeters: 7, yMeters: 6 },
    });
    expect(dragWithoutCheckpoint.status, JSON.stringify(dragWithoutCheckpoint.body)).toBe(201);
    const attachAtMilliseconds = Math.ceil(Number(dragWithoutCheckpoint.body.action.input.attachAtWorldSeconds) * 1_000);
    const beforeCompletionMilliseconds = Math.floor(Number(dragWithoutCheckpoint.body.action.durationWorldSeconds) * 1_000) - 100;
    now += Math.min(attachAtMilliseconds + 100, beforeCompletionMilliseconds);
    const duringDrag = await controlledRuntime.heartbeat(lifeId);
    expect(duringDrag.actions.find((item) => item.id === dragWithoutCheckpoint.body.action.id)).toMatchObject({ status: "running" });
    expect(duringDrag.objectStates.find((item) => item.objectKey === "movable_box")).toMatchObject({
      carrierCharacterId: null,
      state: { movingByCharacterId: playerId },
    });
    const persistedObject = await database.pool.query<{ x_meters: number; y_meters: number }>(
      `select location.x_meters, location.y_meters
       from world_entities entity
       join world_entity_locations location on location.entity_id = entity.id
       where entity.life_id = $1 and entity.instance_key = 'movable_box'`,
      [lifeId],
    );
    expect(persistedObject.rows[0]).toEqual({ x_meters: 7.4, y_meters: 2.2 });

    const navigation = await request(controlledApp)
      .get(`/api/lives/${lifeId}/rooms/${roomId}/navigation`)
      .expect(200);
    const originalBoxCell = navigation.body.cells.find((cell: { column: number; row: number }) =>
      cell.column === 74 && cell.row === 22);
    expect(originalBoxCell.staticObstacleIds).not.toContain("movable_box");
    const liveBoxPosition = duringDrag.objectStates.find((item) => item.objectKey === "movable_box")!.position;
    await request(controlledApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "ordinary-move-releases-dragged-box",
      mode: "walk",
      effort: "normal",
      target: { xMeters: 6, yMeters: 5 },
    }).expect(201);
    const afterReplacement = await controlledRuntime.getSnapshot(lifeId);
    expect(afterReplacement.actions.find((item) => item.id === dragWithoutCheckpoint.body.action.id)).toMatchObject({
      status: "interrupted",
      reasonCode: "superseded_by_new_movement",
    });
    expect(afterReplacement.objectStates.find((item) => item.objectKey === "movable_box")).toMatchObject({
      carrierCharacterId: null,
      position: liveBoxPosition,
      state: { movingByCharacterId: null },
    });
    const persistedReleasedObject = await database.pool.query<{ x_meters: number; y_meters: number }>(
      `select location.x_meters, location.y_meters
       from world_entities entity
       join world_entity_locations location on location.entity_id = entity.id
       where entity.life_id = $1 and entity.instance_key = 'movable_box'`,
      [lifeId],
    );
    expect(persistedReleasedObject.rows[0]?.x_meters).toBeCloseTo(liveBoxPosition.xMeters, 6);
    expect(persistedReleasedObject.rows[0]?.y_meters).toBeCloseTo(liveBoxPosition.yMeters, 6);
    await controlledRuntime.disconnect(lifeId);
  });

  it("拖箱在角落释放后仍保留可移动起点，并能显式恢复已经损坏的旧站位", async () => {
    const testApp = app();
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    const roomId = created.body.room.id as string;
    await request(testApp).post(`/api/lives/${lifeId}/runtime/connect`).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 1 }).expect(200);
    const moveNearBox = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "corner-drag-approach",
      mode: "walk",
      effort: "maximum",
      target: { xMeters: 6.8, yMeters: 1.7 },
    }).expect(201);
    let runtime = await simulationRuntime.advanceForTest(lifeId, 20_000);
    expect(runtime.actions.find((item) => item.id === moveNearBox.body.id)).toMatchObject({ status: "completed" });

    const drag = await request(testApp).post(`/api/lives/${lifeId}/object-movements`).send({
      actorId: playerId,
      idempotencyKey: "corner-drag-release",
      objectKey: "movable_box",
      effort: "maximum",
      target: { xMeters: 1.1, yMeters: 1 },
    });
    expect(drag.status, JSON.stringify(drag.body)).toBe(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 120_000);
    expect(runtime.actions.find((item) => item.id === drag.body.action.id)).toMatchObject({ status: "completed" });
    const releasedBox = runtime.objectStates.find((item) => item.objectKey === "movable_box")!;
    const releasedPlayer = runtime.spatialStates.find((item) => item.characterId === playerId)!;
    expect(releasedBox.state).toMatchObject({ movingByCharacterId: null });
    expect(releasedBox.position.xMeters).toBeCloseTo(1.1, 6);
    expect(releasedBox.position.yMeters).toBeCloseTo(1, 6);
    expect(Math.hypot(
      releasedBox.position.xMeters - releasedPlayer.xMeters,
      releasedBox.position.yMeters - releasedPlayer.yMeters,
    )).toBeGreaterThan(0.9);
    await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "move-after-corner-drag",
      mode: "walk",
      effort: "normal",
      target: { xMeters: 2, yMeters: 2 },
    }).expect(201);

    await simulationRuntime.stopActionsForActor(lifeId, playerId);
    runtime = await simulationRuntime.getSnapshot(lifeId);
    const currentPlayer = runtime.spatialStates.find((item) => item.characterId === playerId)!;
    const currentBox = runtime.objectStates.find((item) => item.objectKey === "movable_box")!;
    await simulationRuntime.updateObjectState({
      lifeId,
      roomId,
      objectKey: "movable_box",
      position: { xMeters: currentPlayer.xMeters, yMeters: currentPlayer.yMeters },
      statePatch: { movingByCharacterId: null },
    });
    const movement = new MovementService(database.db, simulationRuntime);
    await expect(movement.start(lifeId, {
      actorId: playerId,
      idempotencyKey: "broken-position-rejected",
      mode: "walk",
      effort: "normal",
      target: { xMeters: 3, yMeters: 3 },
      waypoints: [],
    })).rejects.toMatchObject({ details: { reason: "invalid_start" } });
    const recovered = await movement.recoverPosition(lifeId, playerId);
    expect(Math.hypot(
      recovered.xMeters - currentPlayer.xMeters,
      recovered.yMeters - currentPlayer.yMeters,
    )).toBeLessThanOrEqual(2);
    expect(recovered).not.toMatchObject({ xMeters: currentPlayer.xMeters, yMeters: currentPlayer.yMeters });
    await expect(movement.start(lifeId, {
      actorId: playerId,
      idempotencyKey: "move-after-position-recovery",
      mode: "walk",
      effort: "normal",
      target: { xMeters: 3, yMeters: 3 },
      waypoints: [],
    })).resolves.toMatchObject({ actorId: playerId, status: "running" });
    expect(currentBox.objectKey).toBe("movable_box");
  });

  it("plans an A* route and advances a character continuously without entering another character", async () => {
    const testApp = app();
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    const companionId = created.body.characters[1].identity.id as string;
    await request(testApp).post(`/api/lives/${lifeId}/runtime/connect`).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 1 }).expect(200);
    const movement = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "walk-across-room",
      mode: "walk",
      effort: "normal",
      target: { xMeters: 8.5, yMeters: 1.5 },
    }).expect(201);
    expect(movement.body).toMatchObject({ actionKey: "walk_to", status: "running" });
    expect(movement.body.pathId).toMatch(/^[0-9a-f-]{36}$/);
    let runtime = await simulationRuntime.getSnapshot(lifeId);
    const path = runtime.movementPaths.find((item) => item.id === movement.body.pathId)!;
    expect(path.gridCells.length).toBeGreaterThan(50);
    expect(path.points.length).toBeLessThan(path.gridCells.length);

    runtime = await simulationRuntime.advanceForTest(lifeId, 500);
    const midway = runtime.spatialStates.find((item) => item.characterId === playerId)!;
    expect(midway.xMeters).toBeGreaterThan(1.5);
    expect(midway.xMeters).toBeLessThan(8.5);
    expect(midway.xMeters * 10 % 1).not.toBeCloseTo(0, 8);

    const zeroClock = await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 0 }).expect(200);
    const pausedAt = zeroClock.body.spatialStates.find((item: { characterId: string }) => item.characterId === playerId);
    const paused = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(paused.spatialStates.find((item) => item.characterId === playerId)).toMatchObject({
      xMeters: pausedAt.xMeters,
      yMeters: pausedAt.yMeters,
    });
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 1 }).expect(200);
    runtime = await simulationRuntime.advanceForTest(lifeId, 10_000);
    expect(runtime.actions.find((item) => item.id === movement.body.id)).toMatchObject({ status: "completed", progress: 1 });
    expect(runtime.movementPaths.find((item) => item.id === movement.body.pathId)?.status).toBe("completed");
    expect(runtime.spatialStates.find((item) => item.characterId === playerId)).toMatchObject({ xMeters: 8.5, yMeters: 1.5 });

    const nearCompanion = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "do-not-overlap-companion",
      mode: "walk",
      effort: "normal",
      target: { xMeters: 8.2, yMeters: 6.8 },
    }).expect(201);
    runtime = await simulationRuntime.getSnapshot(lifeId);
    const adjustedPath = runtime.movementPaths.find((item) => item.id === nearCompanion.body.pathId)!;
    expect(adjustedPath.resolvedTarget).not.toEqual(adjustedPath.requestedTarget);
    expect(Math.hypot(adjustedPath.resolvedTarget.xMeters - 8.2, adjustedPath.resolvedTarget.yMeters - 6.8)).toBeGreaterThanOrEqual(0.5);

    const runBlocked = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: companionId,
      idempotencyKey: "fractured-run",
      mode: "run",
      effort: "maximum",
      target: { xMeters: 7.2, yMeters: 6.8 },
    }).expect(409);
    expect(runBlocked.body.error).toMatchObject({ code: "CONFLICT" });

    const beforeRestart = await simulationRuntime.disconnect(lifeId);
    const persistedPosition = beforeRestart.spatialStates.find((item) => item.characterId === playerId)!;
    simulationRuntime = new SimulationRuntimeCoordinator(database.db);
    const restored = await simulationRuntime.getSnapshot(lifeId);
    expect(restored.spatialStates.find((item) => item.characterId === playerId)).toEqual(persistedPosition);
    const restoredPlayer = restored.spatialStates.find((item) => item.characterId === playerId)!;
    const restoredCompanion = restored.spatialStates.find((item) => item.characterId === companionId)!;
    expect(Math.hypot(restoredPlayer.xMeters - restoredCompanion.xMeters, restoredPlayer.yMeters - restoredCompanion.yMeters)).toBeGreaterThanOrEqual(0.56);
    expect(restored.movementPaths.find((item) => item.id === movement.body.pathId)?.status).toBe("completed");
  });

  it("creates deduplicated visual snapshots and only delivers speech through spatial hearing", async () => {
    const testApp = app();
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    const companionId = created.body.characters[1].identity.id as string;
    expect(created.body.characters[0].senses).toMatchObject({
      fieldOfViewDegrees: 120,
      maxVisionMeters: 12,
      visionSensitivity: 50,
      hearingSensitivity: 50,
      rulesVersion: 1,
    });
    await request(testApp).post(`/api/lives/${lifeId}/runtime/connect`).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 1 }).expect(200);

    const firstLook = await request(testApp).post(`/api/lives/${lifeId}/perception/look-at`).send({
      actorId: playerId,
      idempotencyKey: "look-ring-once",
      target: { kind: "scene_object", key: "small_ring" },
    }).expect(201);
    expect(firstLook.body.action).toMatchObject({ actionKey: "look_at", status: "running" });
    expect(firstLook.body.perception).toMatchObject({
      created: true,
      targetEvaluation: { visible: false, tier: null, reasonCodes: ["below_detail_threshold"] },
    });
    expect(firstLook.body.perception.snapshot.visibleFacts).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: "scene_object:small_ring" }),
    ]));

    const duplicateLook = await request(testApp).post(`/api/lives/${lifeId}/perception/look-at`).send({
      actorId: playerId,
      idempotencyKey: "look-ring-once",
      target: { kind: "scene_object", key: "small_ring" },
    }).expect(201);
    expect(duplicateLook.body.action.id).toBe(firstLook.body.action.id);
    expect(duplicateLook.body.perception).toMatchObject({
      created: false,
      snapshot: { id: firstLook.body.perception.snapshot.id },
    });

    const blockedSpeech = await request(testApp).post(`/api/lives/${lifeId}/speech`).send({
      actorId: playerId,
      idempotencyKey: "speech-behind-wall",
      content: "隔墙测试",
      volume: "loud",
    }).expect(201);
    expect(blockedSpeech.body.action.actionKey).toBe("speak");
    expect(blockedSpeech.body.recipients).toEqual([
      expect.objectContaining({ characterId: companionId, heard: false, understoodSpeech: false, perception: null }),
    ]);
    expect(blockedSpeech.body.recipients[0].evaluation.reasonCodes).toContain("wall_attenuated");

    const movement = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "walk-near-listener",
      mode: "walk",
      effort: "normal",
      target: { xMeters: 7.2, yMeters: 6.8 },
    }).expect(201);
    await simulationRuntime.advanceForTest(lifeId, 20_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === movement.body.id))
      .toMatchObject({ status: "completed" });

    const backgroundSpeech = await request(testApp).post(`/api/lives/${lifeId}/speech`).send({
      actorId: companionId,
      idempotencyKey: "speech-background-near-listener",
      content: "这是同时存在的背景说话",
      volume: "normal",
    }).expect(201);
    expect(backgroundSpeech.body.recipients[0]).toMatchObject({
      characterId: playerId,
      heard: true,
      understoodSpeech: true,
    });

    const heardSpeech = await request(testApp).post(`/api/lives/${lifeId}/speech`).send({
      actorId: playerId,
      idempotencyKey: "speech-near-listener",
      content: "现在应该能听清了",
      volume: "normal",
    }).expect(201);
    expect(heardSpeech.body.recipients).toEqual([
      expect.objectContaining({ characterId: companionId, heard: true, understoodSpeech: true }),
    ]);
    const recipientSnapshot = heardSpeech.body.recipients[0].perception.snapshot;
    expect(recipientSnapshot.audibleFacts).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: backgroundSpeech.body.soundEvent.id }),
      expect.objectContaining({
        sourceId: heardSpeech.body.soundEvent.id,
        facts: expect.arrayContaining([expect.stringContaining("现在应该能听清了")]),
      }),
    ]));
    expect(recipientSnapshot.audibleFacts).toHaveLength(2);

    const snapshots = await request(testApp)
      .get(`/api/lives/${lifeId}/characters/${companionId}/perception-snapshots`)
      .expect(200);
    expect(snapshots.body[0].id).toBe(recipientSnapshot.id);
  });

  it("keeps carried mass, visible exposure, odor ownership and movement sound aligned with the same world relations", async () => {
    const testApp = app();
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    const roomId = created.body.room.id as string;
    await request(testApp).post(`/api/lives/${lifeId}/runtime/connect`).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 1 }).expect(200);

    const worldEntityRepository = new WorldEntityRepository(database.db);
    const ringEntityId = await worldEntityRepository.findEntityIdByInstanceKey(lifeId, "small_ring");
    const jacketEntityId = await worldEntityRepository.findEntityIdByInstanceKey(lifeId, "worn_jacket");
    if (!ringEntityId || !jacketEntityId) throw new Error("气味归属测试缺少戒指或外套实体");
    const initialRuntime = await simulationRuntime.getSnapshot(lifeId);
    const odorRepository = new OdorSourceRepository(database.db);
    await odorRepository.createEntitySource({
      lifeId, roomId, sourceEntityId: ringEntityId, odorKey: "fragrance",
      initialIntensity: 40, appliedAtWorldTime: initialRuntime.clock.worldTime, decayPerWorldMinute: 0.01,
    });
    await odorRepository.createEntitySource({
      lifeId, roomId, sourceEntityId: jacketEntityId, odorKey: "stale_sweat",
      initialIntensity: 36, appliedAtWorldTime: initialRuntime.clock.worldTime, decayPerWorldMinute: 0.01,
    });
    const selfWithWornJacket = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    expect(selfWithWornJacket.olfactory?.contributions).toEqual(expect.arrayContaining([
      expect.objectContaining({ odorKey: "stale_sweat", sourceKind: "worn_item" }),
    ]));

    const moveNearRing = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId, idempotencyKey: "move-near-ring-for-inventory", mode: "walk", effort: "maximum",
      target: { xMeters: 3.0, yMeters: 3.2 },
    }).expect(201);
    await simulationRuntime.advanceForTest(lifeId, 20_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === moveNearRing.body.id))
      .toMatchObject({ status: "completed" });
    const pickup = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "pick-ring-for-inventory", actionKey: "pick_up", objectKey: "small_ring",
    }).expect(201);
    let runtime = await simulationRuntime.advanceForTest(lifeId, 2_000);
    expect(runtime.actions.find((item) => item.id === pickup.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")).toMatchObject({ carrierCharacterId: playerId });

    const observation = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "scene_object", key: "small_ring" },
    });
    expect(observation).toMatchObject({
      visible: true,
      tier: "intimate",
      distanceMeters: 0,
      reasonCodes: ["held_by_observer"],
    });
    const selfWithRing = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    expect(selfWithRing.relatedObservations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        target: { kind: "scene_object", key: "small_ring" },
        exposure: "exposed",
        tier: "intimate",
        distanceMeters: 0,
        reasonCodes: expect.arrayContaining(["observed_as_separate_carried_item"]),
      }),
    ]));
    expect(selfWithRing.olfactory?.contributions).toEqual(expect.arrayContaining([
      expect.objectContaining({ odorKey: "fragrance", sourceKind: "carried_item" }),
    ]));

    const equip = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId,
      idempotencyKey: "equip-ring-after-pickup",
      actionKey: "equip_item",
      objectKey: "small_ring",
      targetSlotKey: "right_ring_finger",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === equip.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")).toMatchObject({
      observationExposure: "exposed",
      locationProjection: {
        kind: "in_entity",
        parentCharacterId: playerId,
        relation: "equipped",
        slotKey: "right_ring_finger",
      },
    });
    const concealedOdor = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    expect(concealedOdor.olfactory?.contributions).toEqual(expect.arrayContaining([
      expect.objectContaining({ odorKey: "fragrance", sourceKind: "worn_item" }),
    ]));
    const equippedRing = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "scene_object", key: "small_ring" },
    });
    expect(equippedRing).toMatchObject({
      visible: true,
      exposure: "exposed",
      facts: expect.arrayContaining(["它是一枚金色戒指，环身宽约两毫米"]),
    });

    const stow = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId,
      idempotencyKey: "stow-ring-in-pocket",
      actionKey: "stow_item",
      objectKey: "small_ring",
      targetContainerObjectKey: "worn_jacket",
      targetSlotKey: "right_pocket",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === stow.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")).toMatchObject({
      observationExposure: "concealed",
      projectionVisibility: "hidden",
      locationProjection: {
        kind: "in_entity",
        parentObjectKey: "worn_jacket",
        relation: "contained",
        slotKey: "right_pocket",
      },
    });
    const concealedSelf = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    expect(concealedSelf.relatedObservations).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ target: { kind: "scene_object", key: "small_ring" } }),
    ]));
    const concealedRing = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "scene_object", key: "small_ring" },
    });
    expect(concealedRing).toMatchObject({
      displayName: "不可见目标",
      visible: false,
      exposure: "concealed",
      facts: [],
      reasonCodes: ["concealed_by_world_relation"],
    });
    const takeOut = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId,
      idempotencyKey: "take-ring-out-of-pocket",
      actionKey: "take_out_item",
      objectKey: "small_ring",
      targetSlotKey: "right_hand",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === takeOut.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")).toMatchObject({
      observationExposure: "exposed",
      projectionVisibility: "visible",
      locationProjection: {
        kind: "in_entity",
        parentCharacterId: playerId,
        relation: "held",
        slotKey: "right_hand",
      },
    });

    const openGroundBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "open-ground-backpack", actionKey: "open_entity", objectKey: "small_backpack",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === openGroundBackpack.body.action.id)).toMatchObject({ status: "completed" });
    const stowInGroundBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId,
      idempotencyKey: "stow-ring-in-ground-backpack",
      actionKey: "stow_item",
      objectKey: "small_ring",
      targetContainerObjectKey: "small_backpack",
      targetSlotKey: "main_compartment",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === stowInGroundBackpack.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")).toMatchObject({
      carrierCharacterId: null,
      observationExposure: "partially_exposed",
      projectionVisibility: "visible",
      locationProjection: {
        kind: "in_entity",
        parentObjectKey: "small_backpack",
        relation: "contained",
        slotKey: "main_compartment",
      },
    });
    const closeGroundBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "close-ground-backpack", actionKey: "close_entity", objectKey: "small_backpack",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === closeGroundBackpack.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")).toMatchObject({
      observationExposure: "concealed", projectionVisibility: "hidden",
    });
    await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "blocked-take-from-closed-backpack", actionKey: "take_out_item", objectKey: "small_ring",
    }).expect(409);
    const reopenGroundBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "reopen-ground-backpack", actionKey: "open_entity", objectKey: "small_backpack",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === reopenGroundBackpack.body.action.id)).toMatchObject({ status: "completed" });
    const takeFromGroundBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "take-ring-from-ground-backpack", actionKey: "take_out_item", objectKey: "small_ring",
      targetSlotKey: "right_hand",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === takeFromGroundBackpack.body.action.id)).toMatchObject({ status: "completed" });

    const pickBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "pick-backpack", actionKey: "pick_up", objectKey: "small_backpack", targetSlotKey: "left_hand",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 2_000);
    expect(runtime.actions.find((item) => item.id === pickBackpack.body.action.id)).toMatchObject({ status: "completed" });
    const equipBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "equip-backpack", actionKey: "equip_item", objectKey: "small_backpack", targetSlotKey: "back",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === equipBackpack.body.action.id)).toMatchObject({ status: "completed" });
    const stowInWornBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId,
      idempotencyKey: "stow-ring-in-worn-backpack",
      actionKey: "stow_item",
      objectKey: "small_ring",
      targetContainerObjectKey: "small_backpack",
      targetSlotKey: "main_compartment",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === stowInWornBackpack.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")).toMatchObject({
      carrierCharacterId: playerId,
      observationExposure: "partially_exposed",
      locationProjection: { parentObjectKey: "small_backpack", relation: "contained" },
    });
    const openBackpackSelf = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    const openBackpackFragrance = openBackpackSelf.olfactory?.contributions
      .find((entry) => entry.odorKey === "fragrance");
    expect(openBackpackFragrance).toMatchObject({ sourceKind: "worn_item" });
    const closeWornBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "close-worn-backpack-with-odor", actionKey: "close_entity", objectKey: "small_backpack",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === closeWornBackpack.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")).toMatchObject({
      observationExposure: "concealed", projectionVisibility: "hidden",
    });
    const closedBackpackSelf = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    const closedBackpackFragrance = closedBackpackSelf.olfactory?.contributions
      .find((entry) => entry.odorKey === "fragrance");
    expect(closedBackpackFragrance).toMatchObject({ sourceKind: "worn_item" });
    expect(openBackpackFragrance!.perceivedIntensity).toBeGreaterThan(closedBackpackFragrance!.perceivedIntensity);
    const reopenWornBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "reopen-worn-backpack-with-odor", actionKey: "open_entity", objectKey: "small_backpack",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === reopenWornBackpack.body.action.id)).toMatchObject({ status: "completed" });
    const nestedLocation = await database.pool.query<{
      child_key: string; parent_key: string; relation: string; slot_key: string;
    }>(`
      select child.instance_key as child_key, parent.instance_key as parent_key,
             location.relation, location.slot_key
      from world_entities child
      join world_entity_locations location on location.entity_id = child.id
      join world_entities parent on parent.id = location.parent_entity_id
      where child.life_id = $1 and child.instance_key = 'small_ring'
    `, [lifeId]);
    expect(nestedLocation.rows[0]).toEqual({
      child_key: "small_ring", parent_key: "small_backpack", relation: "contained", slot_key: "main_compartment",
    });
    const ringEntityRows = await database.pool.query<{ count: string }>(`
      select count(*)::text as count
      from world_entities
      where life_id = $1 and instance_key = 'small_ring'
    `, [lifeId]);
    expect(ringEntityRows.rows[0]?.count).toBe("1");
    const takeFromWornBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "take-ring-from-worn-backpack", actionKey: "take_out_item", objectKey: "small_ring",
      targetSlotKey: "right_hand",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === takeFromWornBackpack.body.action.id)).toMatchObject({ status: "completed" });
    const unequipBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "unequip-backpack", actionKey: "unequip_item", objectKey: "small_backpack", targetSlotKey: "left_hand",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === unequipBackpack.body.action.id)).toMatchObject({ status: "completed" });
    const dropBackpack = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "drop-backpack", actionKey: "put_down", objectKey: "small_backpack",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 2_000);
    expect(runtime.actions.find((item) => item.id === dropBackpack.body.action.id)).toMatchObject({ status: "completed" });

    const stowInJacketPocket = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId,
      idempotencyKey: "stow-ring-in-jacket-pocket",
      actionKey: "stow_item",
      objectKey: "small_ring",
      targetContainerObjectKey: "worn_jacket",
      targetSlotKey: "right_pocket",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === stowInJacketPocket.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")).toMatchObject({
      carrierCharacterId: playerId,
      observationExposure: "concealed",
      projectionVisibility: "hidden",
      locationProjection: { parentObjectKey: "worn_jacket", relation: "contained", slotKey: "right_pocket" },
    });
    const takeFromJacketPocket = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "take-ring-from-jacket-pocket", actionKey: "take_out_item", objectKey: "small_ring",
      targetSlotKey: "right_hand",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === takeFromJacketPocket.body.action.id)).toMatchObject({ status: "completed" });

    const firstMove = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId, idempotencyKey: "carried-ring-first-route", mode: "walk", effort: "normal",
      target: { xMeters: 8, yMeters: 6 },
    }).expect(201);
    expect(firstMove.body.input).toMatchObject({
      carriedObjectKeys: ["small_ring", "worn_jacket"],
      carriedMassKilograms: 0.77,
      carryingCapacityKilograms: expect.any(Number),
      soundEventId: expect.any(String),
    });
    const selfDuringMovement = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    expect(selfDuringMovement.audibleFromTarget).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceId: firstMove.body.input.soundEventId,
        sourceCharacterId: playerId,
        category: "movement_body",
        facts: expect.arrayContaining([expect.stringContaining("脚步声")]),
      }),
    ]));
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    const positionAtReplacement = runtime.spatialStates.find((item) => item.characterId === playerId)!;
    const secondMove = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId, idempotencyKey: "carried-ring-replacement-route", mode: "walk", effort: "normal",
      target: { xMeters: 4, yMeters: 4 },
    }).expect(201);
    runtime = await simulationRuntime.getSnapshot(lifeId);
    expect(runtime.actions.find((item) => item.id === firstMove.body.id)).toMatchObject({
      status: "interrupted",
      reasonCode: "superseded_by_new_movement",
    });
    const secondPath = runtime.movementPaths.find((item) => item.id === secondMove.body.pathId)!;
    expect(secondPath.start.xMeters).toBeCloseTo(positionAtReplacement.xMeters, 6);
    expect(secondPath.start.yMeters).toBeCloseTo(positionAtReplacement.yMeters, 6);
    runtime = await simulationRuntime.advanceForTest(lifeId, 30_000);
    const playerSpatial = runtime.spatialStates.find((item) => item.characterId === playerId)!;
    expect(runtime.actions.find((item) => item.id === secondMove.body.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "small_ring")?.position).toEqual({
      xMeters: playerSpatial.xMeters,
      yMeters: playerSpatial.yMeters,
    });

    await odorRepository.createEnvironmentSource({
      lifeId, roomId, xMeters: playerSpatial.xMeters, yMeters: playerSpatial.yMeters,
      odorKey: "dust_residue", initialIntensity: 20,
      appliedAtWorldTime: runtime.clock.worldTime, decayPerWorldMinute: 20,
    });
    const selfNearFreshResidue = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    expect(selfNearFreshResidue.olfactory?.contributions).toEqual(expect.arrayContaining([
      expect.objectContaining({ odorKey: "dust_residue", sourceKind: "environment" }),
    ]));
    const residueAppliedAt = new Date(runtime.clock.worldTime).getTime();
    for (let elapsed = 0; elapsed < 60_000; elapsed += 5_000) {
      runtime = await simulationRuntime.advanceForTest(lifeId, 5_000);
    }
    expect(new Date(runtime.clock.worldTime).getTime() - residueAppliedAt).toBeGreaterThanOrEqual(60_000);
    const selfAfterResidueDecay = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    expect(selfAfterResidueDecay.olfactory?.contributions
      .some((entry) => entry.odorKey === "dust_residue" && entry.sourceKind === "environment")).toBe(false);

    const drop = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "auto-drop-ring", actionKey: "put_down", objectKey: "small_ring",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 2_000);
    expect(runtime.actions.find((item) => item.id === drop.body.action.id)).toMatchObject({ status: "completed" });
    const droppedRing = runtime.objectStates.find((item) => item.objectKey === "small_ring")!;
    expect(droppedRing.carrierCharacterId).toBeNull();
    const dropDistance = Math.hypot(
      droppedRing.position.xMeters - playerSpatial.xMeters,
      droppedRing.position.yMeters - playerSpatial.yMeters,
    );
    expect(dropDistance).toBeGreaterThan(playerSpatial.occupancyRadiusMeters);
    expect(dropDistance).toBeLessThanOrEqual(1.3);

    const unequipJacket = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "unequip-odor-jacket", actionKey: "unequip_item", objectKey: "worn_jacket", targetSlotKey: "left_hand",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 1_000);
    expect(runtime.actions.find((item) => item.id === unequipJacket.body.action.id)).toMatchObject({ status: "completed" });
    const selfHoldingJacket = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    expect(selfHoldingJacket.olfactory?.contributions).toEqual(expect.arrayContaining([
      expect.objectContaining({ odorKey: "stale_sweat", sourceKind: "carried_item" }),
    ]));
    const dropJacket = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "drop-odor-jacket", actionKey: "put_down", objectKey: "worn_jacket",
    }).expect(201);
    runtime = await simulationRuntime.advanceForTest(lifeId, 2_000);
    expect(runtime.actions.find((item) => item.id === dropJacket.body.action.id)).toMatchObject({ status: "completed" });
    const selfAfterDroppingJacket = await new PerceptionService(database.db, simulationRuntime).inspectTarget(lifeId, {
      actorId: playerId,
      target: { kind: "character", characterId: playerId },
    });
    expect(selfAfterDroppingJacket.olfactory?.contributions
      .some((entry) => entry.odorKey === "stale_sweat")).toBe(false);
  });

  it("commits object actions at completion, updates navigation and emits a perceived alert without forced interruption", async () => {
    const testApp = app();
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    const companionId = created.body.characters[1].identity.id as string;
    const roomId = created.body.room.id as string;
    await request(testApp).post(`/api/lives/${lifeId}/runtime/connect`).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 1 }).expect(200);
    const advanceWorld = async (milliseconds: number) => {
      let snapshot = await simulationRuntime.getSnapshot(lifeId);
      for (let remaining = milliseconds; remaining > 0; remaining -= 5_000) {
        snapshot = await simulationRuntime.advanceForTest(lifeId, Math.min(5_000, remaining));
      }
      return snapshot;
    };

    const moveNearRing = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId, idempotencyKey: "move-near-ring-before-two-hand-drag", mode: "walk", effort: "maximum",
      target: { xMeters: 3.0, yMeters: 3.2 },
    }).expect(201);
    await advanceWorld(20_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === moveNearRing.body.id))
      .toMatchObject({ status: "completed" });
    const heldRing = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "hold-ring-before-two-hand-drag", actionKey: "pick_up", objectKey: "small_ring",
      targetSlotKey: "right_hand",
    }).expect(201);
    await advanceWorld(2_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === heldRing.body.action.id))
      .toMatchObject({ status: "completed" });

    const moveNearBox = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId, idempotencyKey: "move-near-box", mode: "walk", effort: "maximum",
      target: { xMeters: 6.5, yMeters: 2.2 },
    }).expect(201);
    await advanceWorld(20_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === moveNearBox.body.id))
      .toMatchObject({ status: "completed" });

    await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "pick-up-box", actionKey: "pick_up", objectKey: "movable_box",
    }).expect(409);

    const blockedTwoHandDrag = await request(testApp).post(`/api/lives/${lifeId}/object-movements`).send({
      actorId: playerId, idempotencyKey: "two-hand-drag-blocked-by-held-ring", objectKey: "movable_box", effort: "maximum",
      target: { xMeters: 7, yMeters: 4 },
    }).expect(409);
    expect(blockedTwoHandDrag.body.error.message).toMatch(/左右手同时空闲/);
    const dropRing = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "free-hands-before-two-hand-drag", actionKey: "put_down", objectKey: "small_ring",
    }).expect(201);
    await advanceWorld(2_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === dropRing.body.action.id))
      .toMatchObject({ status: "completed" });

    const companionMovement = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: companionId, idempotencyKey: "route-invalidated-by-drag-end", mode: "walk", effort: "normal",
      target: { xMeters: 8.5, yMeters: 1.5 },
    }).expect(201);
    const drag = await request(testApp).post(`/api/lives/${lifeId}/object-movements`).send({
      actorId: playerId, idempotencyKey: "drag-box", objectKey: "movable_box", effort: "maximum",
      target: { xMeters: 7, yMeters: 4 },
    });
    expect(drag.status, JSON.stringify(drag.body)).toBe(201);
    expect(drag.body.action).toMatchObject({
      actionKey: "move_object_to",
      occupiedChannels: { locomotion: 1, hands: 1, attention: 0.4 },
      input: { objectKey: "movable_box", objectMassKilograms: 20, gripMode: "two_hands", handSlotKey: "both_hands" },
    });
    const dragPlanned = await simulationRuntime.getSnapshot(lifeId);
    expect(dragPlanned.movementPaths.find((item) => item.id === drag.body.action.pathId)?.baseSpeedMetersPerSecond)
      .toBeLessThan(2.2);
    let runtime = await advanceWorld(30_000);
    const draggedState = runtime.objectStates.find((item) => item.objectKey === "movable_box")!;
    const playerState = runtime.spatialStates.find((item) => item.characterId === playerId)!;
    expect(runtime.actions.find((item) => item.id === drag.body.action.id)).toMatchObject({ status: "completed" });
    expect(draggedState).toMatchObject({
      carrierCharacterId: null,
      position: { xMeters: 7, yMeters: 4 },
      state: { movingByCharacterId: null },
    });
    expect(Math.hypot(
      draggedState.position.xMeters - playerState.xMeters,
      draggedState.position.yMeters - playerState.yMeters,
    )).toBeGreaterThan(0.3);
    expect(runtime.actions.find((item) => item.id === companionMovement.body.id)).toMatchObject({
      status: "failed",
      reasonCode: "scene_navigation_changed",
    });
    const navigationAfterDrag = await request(testApp)
      .get(`/api/lives/${lifeId}/rooms/${roomId}/navigation`)
      .expect(200);
    const draggedCell = navigationAfterDrag.body.cells.find((cell: { column: number; row: number }) => cell.column === 70 && cell.row === 40);
    expect(draggedCell).toMatchObject({ walkable: false, staticObstacleIds: ["movable_box"] });

    const moveNearAlarm = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId, idempotencyKey: "move-near-alarm", mode: "walk", effort: "maximum",
      target: { xMeters: 2, yMeters: 8.8 },
    }).expect(201);
    runtime = await advanceWorld(20_000);
    expect(runtime.actions.find((item) => item.id === moveNearAlarm.body.id)).toMatchObject({ status: "completed" });

    const wait = await request(testApp).post(`/api/lives/${lifeId}/actions`).send({
      actorId: playerId, idempotencyKey: "wait-during-alarm", actionKey: "wait_for",
      occupiedChannels: { attention: 0.1 }, durationWorldSeconds: 20, input: {},
    }).expect(201);
    const eventId = randomUUID();
    const alert = await request(testApp).post(`/api/lives/${lifeId}/world-events/first-room-alarm`).send({ eventId }).expect(201);
    expect(alert.body).toMatchObject({ created: true, soundEvent: { id: eventId, category: "room_alarm", alertLevel: 2 } });
    expect(alert.body.perceptions.length).toBeGreaterThanOrEqual(1);
    expect(alert.body.perceptions.every((item: { perception: { snapshot: { permittedIntentKeys: string[] } } }) =>
      item.perception.snapshot.permittedIntentKeys.includes("seek_safety"))).toBe(true);
    runtime = await simulationRuntime.getSnapshot(lifeId);
    expect(runtime.actions.find((item) => item.id === wait.body.id)).toMatchObject({ status: "running" });
    expect(runtime.objectStates.find((item) => item.objectKey === "alarm_source")?.state).toMatchObject({ active: true });

    const duplicateAlert = await request(testApp).post(`/api/lives/${lifeId}/world-events/first-room-alarm`).send({ eventId }).expect(201);
    expect(duplicateAlert.body).toMatchObject({ created: false, soundEvent: { id: eventId }, perceptions: [] });
    await request(testApp).post(`/api/lives/${lifeId}/actions/${wait.body.id}/stop`).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ status: "interrupted", reasonCode: "player_stop" }));

    const moveNearCabinet = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId, idempotencyKey: "move-near-cabinet", mode: "walk", effort: "maximum",
      target: { xMeters: 8.2, yMeters: 7.3 },
    }).expect(201);
    await advanceWorld(20_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === moveNearCabinet.body.id))
      .toMatchObject({ status: "completed" });

    const faceCabinet = await request(testApp).post(`/api/lives/${lifeId}/facing`).send({
      actorId: playerId, idempotencyKey: "face-cabinet", target: { kind: "scene_object", key: "cabinet" },
    }).expect(201);
    expect(faceCabinet.body.durationWorldSeconds).toBe(0.1);
    runtime = await advanceWorld(1_000);
    expect(runtime.actions.find((item) => item.id === faceCabinet.body.id)).toMatchObject({ actionKey: "face_to", status: "completed" });
    expect(runtime.spatialStates.find((item) => item.characterId === playerId)?.facingDegrees).toBeGreaterThan(60);

    await request(testApp).post(`/api/lives/${lifeId}/perception/look-at`).send({
      actorId: playerId,
      idempotencyKey: "look-hidden-note-before-opening",
      target: { kind: "scene_object", key: "paper_note" },
    }).expect(404);

    const openCabinet = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "open-cabinet", actionKey: "open_entity", objectKey: "cabinet",
    }).expect(201);
    expect(openCabinet.body.action.durationWorldSeconds).toBe(0.4);
    runtime = await advanceWorld(2_000);
    expect(runtime.actions.find((item) => item.id === openCabinet.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "cabinet")?.state)
      .toMatchObject({ isOpen: true, searched: false });
    expect(runtime.objectStates.find((item) => item.objectKey === "paper_note"))
      .toMatchObject({ projectionVisibility: "hidden", state: { revealed: false } });

    await request(testApp).post(`/api/lives/${lifeId}/perception/look-at`).send({
      actorId: playerId,
      idempotencyKey: "look-hidden-note-before-search",
      target: { kind: "scene_object", key: "paper_note" },
    }).expect(404);

    const searchCabinet = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "search-cabinet", actionKey: "search_container", objectKey: "cabinet",
    }).expect(201);
    expect(searchCabinet.body.action.durationWorldSeconds).toBeLessThanOrEqual(2);
    await request(testApp).post(`/api/lives/${lifeId}/speech`).send({
      actorId: playerId, idempotencyKey: "speak-while-searching", content: "我正在搜索柜子", volume: "normal",
    }).expect(201);
    runtime = await advanceWorld(1_000);
    const parallelSearch = runtime.actions.find((item) => item.id === searchCabinet.body.action.id)!;
    expect(parallelSearch.progress).toBeGreaterThan(0);
    expect(parallelSearch.progress).toBeLessThan(1 / parallelSearch.durationWorldSeconds);
    runtime = await advanceWorld(20_000);
    expect(runtime.actions.find((item) => item.id === searchCabinet.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "cabinet")?.state).toMatchObject({ isOpen: true, searched: true });
    expect(runtime.objectStates.find((item) => item.objectKey === "paper_note"))
      .toMatchObject({ projectionVisibility: "visible", state: { isOpen: false, revealed: true } });
    const runtimeEvents = await database.pool.query<{
      source_key: string;
      source_kind: string;
      fact: { effects: Array<{ kind: string; stateVersion?: number }> };
    }>(
      `select "source_key", "source_kind", "fact" from "simulation_world_events"
       where "source_key" = any($1::varchar[]) order by "started_at_world_time"`,
      [[openCabinet.body.action.id, searchCabinet.body.action.id]],
    );
    expect(runtimeEvents.rows).toHaveLength(2);
    expect(runtimeEvents.rows.every((event) => event.source_kind === "runtime_action")).toBe(true);
    expect(runtimeEvents.rows.at(-1)?.fact.effects).toContainEqual(expect.objectContaining({
      kind: "entity_state",
      stateVersion: runtime.objectStates.find((item) => item.objectKey === "cabinet")?.stateVersion,
    }));

    const closeCabinet = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "close-cabinet", actionKey: "close_entity", objectKey: "cabinet",
    }).expect(201);
    runtime = await advanceWorld(2_000);
    expect(runtime.actions.find((item) => item.id === closeCabinet.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "paper_note")?.projectionVisibility).toBe("hidden");
    await request(testApp).post(`/api/lives/${lifeId}/perception/look-at`).send({
      actorId: playerId,
      idempotencyKey: "look-hidden-note-after-closing",
      target: { kind: "scene_object", key: "paper_note" },
    }).expect(404);

    const reopenCabinet = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "reopen-cabinet", actionKey: "open_entity", objectKey: "cabinet",
    }).expect(201);
    runtime = await advanceWorld(2_000);
    expect(runtime.actions.find((item) => item.id === reopenCabinet.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "paper_note")?.projectionVisibility).toBe("visible");

    const unfoldNote = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "unfold-paper-note", actionKey: "open_entity", objectKey: "paper_note",
    }).expect(201);
    expect(unfoldNote.body.action.durationWorldSeconds).toBe(0.4);
    runtime = await advanceWorld(1_000);
    expect(runtime.actions.find((item) => item.id === unfoldNote.body.action.id)).toMatchObject({ status: "completed" });

    const moveIntimateToNote = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId, idempotencyKey: "move-intimate-to-note", mode: "walk", effort: "maximum",
      target: { xMeters: 8.2, yMeters: 7.85 },
    }).expect(201);
    runtime = await advanceWorld(5_000);
    expect(runtime.actions.find((item) => item.id === moveIntimateToNote.body.id)).toMatchObject({ status: "completed" });
    const faceNote = await request(testApp).post(`/api/lives/${lifeId}/facing`).send({
      actorId: playerId, idempotencyKey: "face-paper-note", target: { kind: "scene_object", key: "paper_note" },
    }).expect(201);
    runtime = await advanceWorld(1_000);
    expect(runtime.actions.find((item) => item.id === faceNote.body.id)).toMatchObject({ status: "completed" });
    const intimateLook = await request(testApp).post(`/api/lives/${lifeId}/perception/look-at`).send({
      actorId: playerId,
      idempotencyKey: "look-unfolded-note-intimately",
      target: { kind: "scene_object", key: "paper_note" },
    }).expect(201);
    expect(intimateLook.body.perception.targetEvaluation).toMatchObject({ visible: true, tier: "near" });
    expect(intimateLook.body.perception.snapshot.visibleFacts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceId: "scene_object:paper_note",
        tier: "near",
        facts: expect.arrayContaining([
          "带抽屉柜体的抽屉里有一角米白色薄片",
          "露出的薄片边缘压着两道折线",
        ]),
      }),
    ]));
    expect(intimateLook.body.perception.snapshot.visibleFacts.find(
      (fact: { sourceId: string }) => fact.sourceId === "scene_object:paper_note",
    ).facts).not.toContain("两行字写着“第一房间观察测试”，下方标着数字 17");

    const moveNearMechanism = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId, idempotencyKey: "move-near-mechanism", mode: "walk", effort: "maximum",
      target: { xMeters: 2.2, yMeters: 8.8 },
    }).expect(201);
    runtime = await advanceWorld(20_000);
    expect(runtime.actions.find((item) => item.id === moveNearMechanism.body.id)).toMatchObject({ status: "completed" });
    const manipulate = await request(testApp).post(`/api/lives/${lifeId}/object-actions`).send({
      actorId: playerId, idempotencyKey: "manipulate-mechanism", actionKey: "manipulate_mechanism", objectKey: "mechanism",
    }).expect(201);
    runtime = await advanceWorld(20_000);
    expect(runtime.actions.find((item) => item.id === manipulate.body.action.id)).toMatchObject({ status: "completed" });
    expect(runtime.objectStates.find((item) => item.objectKey === "mechanism")?.state).toMatchObject({ activated: true });

    await simulationRuntime.disconnect(lifeId);
    simulationRuntime = new SimulationRuntimeCoordinator(database.db);
    const restored = await simulationRuntime.getSnapshot(lifeId);
    expect(restored.objectStates.find((item) => item.objectKey === "movable_box")).toMatchObject({
      carrierCharacterId: null,
      position: { xMeters: 7, yMeters: 4 },
    });
    expect(restored.objectStates.find((item) => item.objectKey === "cabinet")?.state).toMatchObject({ searched: true });
    expect(restored.objectStates.find((item) => item.objectKey === "paper_note")).toMatchObject({
      projectionVisibility: "visible",
      state: { isOpen: true, revealed: true },
    });
    const componentRows = await database.pool.query<{
      instance_key: string;
      component_key: string;
      data: Record<string, unknown>;
    }>(`
      select entity.instance_key, component.component_key, component.data
      from world_entities entity
      join world_entity_component_states component on component.entity_id = entity.id
      where entity.life_id = $1
      order by entity.instance_key, component.component_key
    `, [lifeId]);
    expect(componentRows.rows).toEqual([
      { instance_key: "alarm_source", component_key: "alarm", data: { active: false, activeUntilWorldTime: null } },
      { instance_key: "cabinet", component_key: "container", data: { searched: true } },
      { instance_key: "cabinet", component_key: "openable", data: { isOpen: true } },
      { instance_key: "mechanism", component_key: "mechanism", data: { activated: true } },
      { instance_key: "paper_note", component_key: "discoverability", data: { revealed: true } },
      { instance_key: "paper_note", component_key: "openable", data: { isOpen: true } },
      { instance_key: "small_backpack", component_key: "container", data: { searched: true } },
      { instance_key: "small_backpack", component_key: "openable", data: { isOpen: false } },
    ]);
    const unifiedEntityCount = await database.pool.query<{ count: string }>(`
      select count(*)::text as count
      from world_entities
      where life_id = $1
        and instance_key in ('alarm_source', 'cabinet', 'movable_box', 'mechanism', 'paper_note', 'small_ring', 'worn_jacket', 'small_backpack')
    `, [lifeId]);
    expect(unifiedEntityCount.rows[0]?.count).toBe("8");
    const loadedLife = await request(app()).get(`/api/lives/${lifeId}`).expect(200);
    expect(loadedLife.body.scene.objects.find((item: { key: string }) => item.key === "movable_box")).toMatchObject({
      position: { xMeters: 7, yMeters: 4 },
    });
  });

  it("turns a forced character request into an approach-and-drag task that can speak in parallel and restore", async () => {
    const gateway = new ScriptedModelGateway();
    const testApp = app(true, gateway);
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    const companionId = created.body.characters[1].identity.id as string;
    await request(testApp).post(`/api/lives/${lifeId}/runtime/connect`).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 1 }).expect(200);
    const advanceWorld = async (milliseconds: number) => {
      let snapshot = await simulationRuntime.getSnapshot(lifeId);
      for (let remaining = milliseconds; remaining > 0; remaining -= 5_000) {
        snapshot = await simulationRuntime.advanceForTest(lifeId, Math.min(5_000, remaining));
      }
      return snapshot;
    };

    const moveNearCompanion = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: playerId,
      idempotencyKey: "forced-carry-player-near-companion",
      mode: "walk",
      effort: "maximum",
      target: { xMeters: 8.1, yMeters: 6.4 },
    }).expect(201);
    await advanceWorld(25_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === moveNearCompanion.body.id))
      .toMatchObject({ status: "completed" });

    gateway.enqueue('{"reply":"好。","intentKey":null}');
    const requested = await request(testApp).post(`/api/lives/${lifeId}/conversation/entries`).send({
      entryType: "character_request",
      actorId: playerId,
      idempotencyKey: "forced-carry-character-request",
      content: "把箱子搬到 7,4",
      volume: "normal",
      targetCharacterId: companionId,
      decisionMode: "developer_forced",
    }).expect(201);
    expect({
      status: requested.body.turn.status,
      errorCode: requested.body.turn.errorCode,
      actionId: requested.body.turn.actionId,
      messages: requested.body.snapshot.messages.slice(-5).map((message: { type: string; content: string }) => ({
        type: message.type,
        content: message.content,
      })),
    }).toEqual({
      status: "completed",
      errorCode: null,
      actionId: expect.any(String),
      messages: expect.any(Array),
    });
    expect(requested.body.snapshot.decisions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        turnId: requested.body.turn.id,
        decisionKey: "accept_character_request",
        selectedOptionKey: "accept",
        contextModifiers: expect.arrayContaining([{ key: "developer_forced", value: 1 }]),
      }),
    ]));
    let runtime = await simulationRuntime.getSnapshot(lifeId);
    const dragAction = runtime.actions.find((item) => item.id === requested.body.turn.actionId)!;
    expect(dragAction).toMatchObject({
      actorId: companionId,
      actionKey: "move_object_to",
      status: "running",
      occupiedChannels: { locomotion: 1, hands: 1, attention: 0.4 },
      input: { objectKey: "movable_box", attachAtWorldSeconds: expect.any(Number) },
    });
    expect(runtime.objectStates.find((item) => item.objectKey === "movable_box")?.carrierCharacterId).toBeNull();

    await advanceWorld(2_500);
    runtime = await simulationRuntime.getSnapshot(lifeId);
    expect(runtime.actions.find((item) => item.id === dragAction.id)?.status).toBe("running");
    gateway.enqueue('{"reply":"我还在搬，能听见你。","intentKey":null}');
    const duringCarry = await request(testApp).post(`/api/lives/${lifeId}/conversation/entries`).send({
      entryType: "map_speech",
      actorId: playerId,
      idempotencyKey: "speak-during-forced-carry",
      content: "搬的时候也继续跟我说话。",
      volume: "loud",
      targetCharacterId: companionId,
    }).expect(201);
    expect(duringCarry.body.turn.status).toBe("completed");
    runtime = await simulationRuntime.getSnapshot(lifeId);
    expect(runtime.actions.some((item) =>
      item.actorId === companionId && item.actionKey === "speak" && item.status === "running")).toBe(true);
    expect(runtime.actions.find((item) => item.id === dragAction.id)?.status).toBe("running");

    runtime = await advanceWorld(180_000);
    const completedDrag = runtime.actions.find((item) => item.id === dragAction.id)!;
    const companionState = runtime.spatialStates.find((item) => item.characterId === companionId)!;
    expect(completedDrag).toMatchObject({ status: "completed", reasonCode: "duration_completed" });
    const completedBoxState = runtime.objectStates.find((item) => item.objectKey === "movable_box")!;
    expect(completedBoxState).toMatchObject({
      carrierCharacterId: null,
      state: { movingByCharacterId: null },
    });
    expect(completedBoxState.position.xMeters).toBeCloseTo(7, 6);
    expect(completedBoxState.position.yMeters).toBeCloseTo(4, 6);
    expect(Math.hypot(companionState.xMeters - 7, companionState.yMeters - 4)).toBeGreaterThan(0.3);
    const conversation = await request(testApp).get(`/api/lives/${lifeId}/conversation`).expect(200);
    const orderedMessages = conversation.body.messages as Array<{
      sequence: number;
      worldTime: string;
      sourceRefId: string | null;
      content: string;
    }>;
    expect(orderedMessages.filter((message) =>
      message.sourceRefId === dragAction.id && /(?:开始行动|行动已开始)/u.test(message.content))).toHaveLength(1);
    expect(orderedMessages.map((message) => new Date(message.worldTime).getTime())).toEqual(
      [...orderedMessages]
        .sort((left, right) => left.sequence - right.sequence)
        .map((message) => new Date(message.worldTime).getTime())
        .sort((left, right) => left - right),
    );

    await simulationRuntime.disconnect(lifeId);
    simulationRuntime = new SimulationRuntimeCoordinator(database.db);
    const restored = await simulationRuntime.getSnapshot(lifeId);
    expect(restored.actions.find((item) => item.id === dragAction.id)).toMatchObject({ status: "completed" });
    expect(restored.objectStates.find((item) => item.objectKey === "movable_box")).toMatchObject({
      carrierCharacterId: null,
      state: {},
    });
  });

  it("persists spatial conversation turns, isolates unheard speech, observes cache usage and retries only the failed model stage", async () => {
    const gateway = new ScriptedModelGateway();
    const testApp = app(true, gateway);
    const created = await request(testApp).post("/api/developer/lives").send(lifeInput()).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    const companionId = created.body.characters[1].identity.id as string;
    await request(testApp).post(`/api/lives/${lifeId}/runtime/connect`).expect(200);
    await request(testApp).patch(`/api/lives/${lifeId}/clock`).send({ selectedTimeScale: 1 }).expect(200);
    const advanceWorld = async (milliseconds: number) => {
      let snapshot = await simulationRuntime.getSnapshot(lifeId);
      for (let remaining = milliseconds; remaining > 0; remaining -= 5_000) {
        snapshot = await simulationRuntime.advanceForTest(lifeId, Math.min(5_000, remaining));
      }
      return snapshot;
    };

    await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send({
        entryType: "map_speech",
        actorId: companionId,
        idempotencyKey: "reject-user-authored-character-speech",
        content: "这句话不能由玩家替角色提交。",
        volume: "normal",
        targetCharacterId: playerId,
      })
      .expect(409);

    const unheardInput = {
      entryType: "map_speech",
      actorId: playerId,
      idempotencyKey: "conversation-unheard",
      content: "这句话隔着房间不应该进模型",
      volume: "normal",
      targetCharacterId: companionId,
    };
    const unheard = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send(unheardInput)
      .expect(201);
    expect(unheard.body.turn).toMatchObject({ status: "completed", errorCode: "TARGET_DID_NOT_HEAR" });
    expect(gateway.requests).toHaveLength(0);

    const moveNearCompanion = await request(testApp).post(`/api/lives/${lifeId}/conversation/entries`).send({
      entryType: "map_click",
      actorId: playerId,
      idempotencyKey: "conversation-move-near",
      mode: "walk",
      effort: "maximum",
      target: { xMeters: 8.1, yMeters: 6.4 },
      waypoints: [{ xMeters: 4.6, yMeters: 1.5 }],
    }).expect(201);
    expect(moveNearCompanion.body.turn).toMatchObject({ status: "action_started", actionId: expect.any(String) });
    expect(moveNearCompanion.body.snapshot.messages.some((message: { content: string }) =>
      message.content === "移动行动已开始。")).toBe(false);
    expect(moveNearCompanion.body.snapshot.messages.some((message: { content: string }) =>
      message.content.includes("此时并未完成"))).toBe(false);
    await advanceWorld(20_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === moveNearCompanion.body.turn.actionId))
      .toMatchObject({ status: "completed" });

    gateway.enqueue('{"reply":"我听见了，而且只会描述已经发生的事。","intentKey":null}', {
      cacheCreationTokens: 80,
  });

    const firstInput = {
      entryType: "map_speech",
      actorId: playerId,
      idempotencyKey: "conversation-near-first",
      content: "你现在听得见吗？",
      volume: "normal",
      targetCharacterId: companionId,
    };
    const first = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send(firstInput)
      .expect(201);
    expect(first.body.turn.status).toBe("completed");
    expect(first.body.snapshot.messages.map((message: { type: string }) => message.type)).toEqual(
      expect.arrayContaining(["player", "action", "character"]),
    );
    expect(first.body.snapshot.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "action",
        content: expect.stringContaining("听清：房间同伴"),
      }),
      expect.objectContaining({
        type: "character",
        content: "我听见了，而且只会描述已经发生的事。",
      }),
    ]));
    expect(first.body.snapshot.modelCalls.at(-1)).toMatchObject({
      status: "succeeded",
      usage: { cacheCreationTokens: 80, evidence: "provider_reported" },
    });
    expect(gateway.requests).toHaveLength(1);
    expect(JSON.stringify(gateway.requests[0]?.history)).not.toContain("隔着房间不应该进模型");
    expect(gateway.requests[0]?.tailContext).toMatchObject({ currentSpeech: "你现在听得见吗？" });

    const messageCount = first.body.snapshot.messages.length as number;
    const duplicate = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send(firstInput)
      .expect(201);
    expect(duplicate.body.snapshot.messages).toHaveLength(messageCount);
    expect(gateway.requests).toHaveLength(1);
    await advanceWorld(5_000);

    gateway.enqueue('{"reply":"第二次也听清了。","intentKey":null}', { cacheReadTokens: 80 });
    const second = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send({ ...firstInput, idempotencyKey: "conversation-near-second", content: "再确认一次。" })
      .expect(201);
    const successfulCalls = second.body.snapshot.modelCalls.filter((call: { status: string }) => call.status === "succeeded");
    expect(successfulCalls.at(-1)).toMatchObject({
      firstDiffSource: "message_tail",
      usage: { cacheReadTokens: 80, evidence: "provider_reported" },
    });
    expect(successfulCalls.at(-1).messagePrefixHash).toBe(successfulCalls.at(-2).messagePrefixHash);
    expect(successfulCalls.at(-1).requestEnvelopeHash).not.toBe(successfulCalls.at(-2).requestEnvelopeHash);
    await advanceWorld(5_000);

    await request(testApp).post(`/api/lives/${lifeId}/actions`).send({
      actorId: companionId,
      idempotencyKey: "block-companion-voice-before-model-reply",
      actionKey: "development_channel_hold",
      occupiedChannels: { voice: 1, attention: 0.2 },
      durationWorldSeconds: 8,
      input: {},
    }).expect(201);
    gateway.enqueue('{"reply":"这句已经生成，只等说话通道恢复。","intentKey":null}');
    const gatewayCallsBeforeBlockedSpeech = gateway.requests.length;
    const speechBlocked = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send({
        ...firstInput,
        idempotencyKey: "conversation-character-speech-blocked",
        content: "先想好再等你能说时回答。",
      })
      .expect(201);
    expect(speechBlocked.body.turn).toMatchObject({
      status: "model_failed",
      errorCode: "CHARACTER_SPEECH_BLOCKED",
      modelCallId: expect.any(String),
    });
    expect(gateway.requests).toHaveLength(gatewayCallsBeforeBlockedSpeech + 1);
    await advanceWorld(12_000);
    const retriedBlockedSpeech = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/turns/${speechBlocked.body.turn.id}/retry-model`)
      .send({ idempotencyKey: "retry-with-committed-model-output" })
      .expect(200);
    expect(retriedBlockedSpeech.body.turns.find((turn: { id: string }) => turn.id === speechBlocked.body.turn.id))
      .toMatchObject({ status: "completed", errorCode: null });
    expect(retriedBlockedSpeech.body.messages.filter((message: { turnId: string; type: string }) =>
      message.turnId === speechBlocked.body.turn.id && message.type === "character")).toHaveLength(1);
    expect(gateway.requests).toHaveLength(gatewayCallsBeforeBlockedSpeech + 1);
    await advanceWorld(5_000);

    const blockingGateway = new BlockingModelGateway();
    const blockingApp = app(true, blockingGateway);
    await request(blockingApp).patch(`/api/lives/${lifeId}/clock`).send({ autoPauseDuringInteraction: true }).expect(200);
    const cancelledInput = {
      ...firstInput,
      idempotencyKey: "conversation-model-cancelled",
      content: "这次回复要由玩家主动停止。",
    };
    const blockedSubmission = request(blockingApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send(cancelledInput)
      .then((response) => response);
    await blockingGateway.started;
    const pausedDuringModel = await simulationRuntime.getSnapshot(lifeId);
    expect(pausedDuringModel.clock.effectiveTimeScale).toBe(0);
    expect(pausedDuringModel.clock.automaticPauseReasons.some((reason) => reason.startsWith("model_generation:"))).toBe(true);
    const cancellation = await request(blockingApp)
      .post(`/api/lives/${lifeId}/conversation/cancel-model`)
      .send({ turnIdempotencyKey: cancelledInput.idempotencyKey })
      .expect(200);
    expect(cancellation.body).toMatchObject({ cancelled: true, turnId: expect.any(String) });
    const cancelled = await blockedSubmission;
    expect(cancelled.status).toBe(201);
    expect(cancelled.body.turn).toMatchObject({ status: "model_failed", errorCode: "MODEL_CANCELLED" });
    const resumedAfterCancel = await simulationRuntime.getSnapshot(lifeId);
    expect(resumedAfterCancel.clock.automaticPauseReasons).toEqual([]);
    expect(resumedAfterCancel.clock.effectiveTimeScale).toBe(1);
    await request(blockingApp).patch(`/api/lives/${lifeId}/clock`).send({ autoPauseDuringInteraction: false }).expect(200);
    await advanceWorld(5_000);

    gateway.fail();
    const failed = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/entries`)
      .send({ ...firstInput, idempotencyKey: "conversation-model-failure", content: "这次模型先失败。" })
      .expect(201);
    expect(failed.body.turn).toMatchObject({ status: "model_failed", errorCode: "TEST_MODEL_FAILURE" });
    const actionIdsBeforeRetry = new Set((await simulationRuntime.getSnapshot(lifeId)).actions.map((item) => item.id));
    gateway.enqueue('{"reply":"重试只补上了回复。","intentKey":"fly_away"}');
    const retried = await request(testApp)
      .post(`/api/lives/${lifeId}/conversation/turns/${failed.body.turn.id}/retry-model`)
      .send({ idempotencyKey: "retry-model-once" })
      .expect(200);
    expect(retried.body.turns.find((turn: { id: string }) => turn.id === failed.body.turn.id)).toMatchObject({ status: "completed" });
    expect(retried.body.messages.filter((message: { turnId: string; type: string }) =>
      message.turnId === failed.body.turn.id && message.type === "player")).toHaveLength(1);
    expect(retried.body.messages.some((message: { content: string }) =>
      message.content.includes("fly_away") && message.content.includes("未执行"))).toBe(true);
    const actionsAfterRetry = (await simulationRuntime.getSnapshot(lifeId)).actions;
    expect(actionsAfterRetry.filter((item) => !actionIdsBeforeRetry.has(item.id)).map((item) => item.actionKey))
      .toEqual(["speak"]);

    await advanceWorld(5_000);
    const moveCompanionNearAlarm = await request(testApp).post(`/api/lives/${lifeId}/movements`).send({
      actorId: companionId,
      idempotencyKey: "conversation-companion-near-alarm",
      mode: "walk",
      effort: "maximum",
      target: { xMeters: 2, yMeters: 8.8 },
    }).expect(201);
    await advanceWorld(30_000);
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.find((item) => item.id === moveCompanionNearAlarm.body.id))
      .toMatchObject({ status: "completed" });
    gateway.enqueue('{"reply":"警报响了，我要先离开这里！","intentKey":"seek_safety"}');
    const alert = await request(testApp)
      .post(`/api/lives/${lifeId}/world-events/first-room-alarm`)
      .send({ eventId: randomUUID() })
      .expect(201);
    expect(alert.body.perceptions.some((item: { actorId: string }) => item.actorId === companionId)).toBe(true);
    const afterAlert = await request(testApp).get(`/api/lives/${lifeId}/conversation`).expect(200);
    expect(afterAlert.body.messages.some((message: { type: string; content: string }) =>
      message.type === "world" && message.content.includes("警报"))).toBe(true);
    const alertActionMessages = afterAlert.body.messages
      .filter((message: { type: string }) => message.type === "action")
      .map((message: { content: string }) => message.content);
    expect(alertActionMessages.some((message: string) =>
      message.includes("受控意图 seek_safety 已通过程序校验") && message.includes("步行"))).toBe(true);
    expect(afterAlert.body.modelCalls.at(-1)).toMatchObject({
      status: "succeeded",
      responseIntentKey: "seek_safety",
    });
    expect((await simulationRuntime.getSnapshot(lifeId)).actions.some((action) =>
      action.actorId === companionId && action.actionKey === "walk_to" && action.idempotencyKey.includes("seek-safety"))).toBe(true);

    await simulationRuntime.disconnect(lifeId);
    simulationRuntime = new SimulationRuntimeCoordinator(database.db);
    const restored = await request(app(true, gateway)).get(`/api/lives/${lifeId}/conversation`).expect(200);
    const restoredSequences = restored.body.messages.map((message: { sequence: number }) => message.sequence);
    expect(restoredSequences).toEqual([...restoredSequences].sort((a, b) => a - b));
    expect(restored.body.turns.find((turn: { id: string }) => turn.id === failed.body.turn.id)).toMatchObject({ status: "completed" });
  }, 15_000);

  it("随机人物首次模型回复在同一次调用中升格自然语言人格，后续只沿用不重写", async () => {
    const gateway = new ScriptedModelGateway();
    const testApp = app(true, gateway);
    const created = await request(testApp).post("/api/developer/lives").send({
      ...lifeInput(),
      lifeName: "重要人物升格验收人生",
    }).expect(201);
    const lifeId = created.body.life.id as string;
    const playerId = created.body.characters[0].identity.id as string;
    const generated = await new DeveloperLifeService(
      database.db,
      simulationRuntime,
      createConfig().developerIdentity,
    ).generateCharacterAt(lifeId, {
      generationSeed: "personality-promotion-random-character",
      xMeters: 2.5,
      yMeters: 1.5,
    });
    await new CharacterEventMaterializer(database.db).materializeExperienceFacet({
      lifeId,
      characterId: generated.id,
      worldTime: created.body.clock.worldTime as string,
      materializedBy: "simulation",
    });
    const personalityProfile = "她待人时通常先观察对方真正需要什么，再用简洁而不失温度的方式回应。她希望显得可靠，却会在事情失去把握时短暂停顿；这种谨慎与想主动帮忙的冲动彼此拉扯，使她的表达既克制又偶尔显出明快。";
    gateway.enqueue(JSON.stringify({
      reply: "我听见了，你想先从哪件事说起？",
      intentKey: null,
      personalityProfile,
    }));
    const first = await request(testApp).post(`/api/lives/${lifeId}/conversation/entries`).send({
      entryType: "map_speech",
      actorId: playerId,
      idempotencyKey: "promote-random-character-first-reply",
      content: "我们聊聊吧。",
      volume: "normal",
      targetCharacterId: generated.id,
    }).expect(201);
    expect(first.body.turn.status).toBe("completed");
    expect(gateway.requests).toHaveLength(1);
    expect(gateway.requests[0]?.outputContract).toMatchObject({
      required: ["reply", "intentKey", "personalityProfile"],
    });
    expect(gateway.requests[0]?.stableCharacterContext).toMatchObject({
      expressionNotes: "",
      personalityBasis: { appearanceFacts: expect.any(Array), facets: expect.any(Array) },
      experienceContext: {
        rendererVersion: "character-experience-text-v4",
        facts: expect.any(Array),
        references: expect.any(Array),
      },
    });
    const modelExperience = gateway.requests[0]?.stableCharacterContext.experienceContext as {
      facts: Array<{ referenceKeys: string[] }>;
      references: Array<{ referenceKey: string }>;
    };
    expect(new Set(modelExperience.references.map((reference) => reference.referenceKey)).size)
      .toBe(modelExperience.references.length);
    expect((gateway.requests[0]?.stableCharacterContext.personalityBasis as { facets: Array<{ facetKey: string }> }).facets)
      .not.toContainEqual(expect.objectContaining({ facetKey: "experience.known_events" }));
    const personalityFacet = await new CharacterFacetRepository(database.db).find(
      generated.id,
      "personality.narrative",
    );
    expect(personalityFacet?.payload).toMatchObject({
      description: personalityProfile,
      status: "materialized",
      sourceFacetKeys: expect.arrayContaining(["appearance.base"]),
    });
    expect((await new CharacterStateRepository(database.db).findByCharacterIds([generated.id])).get(generated.id))
      .toMatchObject({ profile: { expressionNotes: personalityProfile } });

    await simulationRuntime.advanceForTest(lifeId, 10_000);
    gateway.enqueue('{"reply":"可以，我们接着说。","intentKey":null}');
    const second = await request(testApp).post(`/api/lives/${lifeId}/conversation/entries`).send({
      entryType: "map_speech",
      actorId: playerId,
      idempotencyKey: "promote-random-character-second-reply",
      content: "那就继续。",
      volume: "normal",
      targetCharacterId: generated.id,
    }).expect(201);
    expect(second.body.turn.status).toBe("completed");
    expect(gateway.requests).toHaveLength(2);
    expect(gateway.requests[1]?.outputContract).toMatchObject({ required: ["reply", "intentKey"] });
    expect(gateway.requests[1]?.stableCharacterContext).toMatchObject({ expressionNotes: personalityProfile });
    expect(gateway.requests[1]?.stableCharacterContext).not.toHaveProperty("personalityBasis");
    expect((await new CharacterFacetRepository(database.db).find(generated.id, "personality.narrative"))?.payload)
      .toEqual(personalityFacet?.payload);

    const noModelApp = app();
    const noModelLife = await request(noModelApp).post("/api/developer/lives").send({
      ...lifeInput(),
      lifeName: "无模型升格边界验收人生",
    }).expect(201);
    const noModelLifeId = noModelLife.body.life.id as string;
    const noModelPlayerId = noModelLife.body.characters[0].identity.id as string;
    const ordinaryCharacter = await new DeveloperLifeService(
      database.db,
      simulationRuntime,
      createConfig().developerIdentity,
    ).generateCharacterAt(noModelLifeId, {
      generationSeed: "personality-promotion-no-model-character",
      xMeters: 2.5,
      yMeters: 1.5,
    });
    const unavailable = await request(noModelApp).post(`/api/lives/${noModelLifeId}/conversation/entries`).send({
      entryType: "map_speech",
      actorId: noModelPlayerId,
      idempotencyKey: "ordinary-character-without-model",
      content: "没有模型时不要假装你已经形成了完整人格。",
      volume: "normal",
      targetCharacterId: ordinaryCharacter.id,
    }).expect(201);
    expect(unavailable.body.turn).toMatchObject({
      status: "model_failed",
      errorCode: "MODEL_NOT_CONFIGURED",
    });
    expect(await new CharacterFacetRepository(database.db).find(ordinaryCharacter.id, "personality.narrative"))
      .toBeNull();
    expect((await new CharacterStateRepository(database.db).findByCharacterIds([ordinaryCharacter.id]))
      .get(ordinaryCharacter.id)?.profile.expressionNotes).toBe("");
  });
});
