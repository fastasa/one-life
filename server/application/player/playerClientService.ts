import {
  PLAYER_PROTOCOL_VERSION,
  PlayerCommandResponseSchema,
  PlayerCharacterCatalogsResponseSchema,
  PlayerCharacterAppearanceUpdateResponseSchema,
  PlayerConversationUpdateSchema,
  PlayerCreateLifeRequestSchema,
  PlayerCreateLifeResponseSchema,
  PlayerLifeSnapshotSchema,
  PlayerNavigationDebugResponseSchema,
  PlayerDeveloperMaterializeMarkerOriginRequestSchema,
  PlayerDeveloperMaterializeMarkerOriginResponseSchema,
  PlayerDeveloperMaterializeOccupationResponseSchema,
  PlayerDeveloperMaterializeProgressiveFacetRequestSchema,
  PlayerDeveloperMaterializeProgressiveFacetResponseSchema,
  PlayerDeveloperGenerateCharacterRequestSchema,
  PlayerDeveloperGenerateCharacterResponseSchema,
  PlayerDeveloperCharacterListResponseSchema,
  PlayerDeveloperGenerateCharacterBatchRequestSchema,
  PlayerDeveloperGenerateCharacterBatchResponseSchema,
  PlayerDeveloperActivateCharacterRequestSchema,
  PlayerDeveloperActivateCharacterResponseSchema,
  PlayerDeveloperDeleteCharacterResponseSchema,
  PlayerDeveloperBatchDeleteCharactersRequestSchema,
  PlayerDeveloperBatchDeleteCharactersResponseSchema,
  PlayerDeveloperDiscoverCharacterFacetRequestSchema,
  PlayerDeveloperDiscoverCharacterFacetResponseSchema,
  PlayerDeveloperTimeResponseSchema,
  PlayerStateUpdateSchema,
  type PlayerCommand,
  type PlayerCommandResponse,
  type PlayerCharacterCatalogsResponse,
  type PlayerCharacterAppearanceUpdateRequest,
  type PlayerCharacterAppearanceUpdateResponse,
  type PlayerConversationUpdate,
  type PlayerCreateLifeRequest,
  type PlayerCreateLifeResponse,
  type PlayerLifeSnapshot,
  type PlayerNavigationDebugResponse,
  type PlayerDeveloperMaterializeMarkerOriginRequest,
  type PlayerDeveloperMaterializeMarkerOriginResponse,
  type PlayerDeveloperMaterializeOccupationResponse,
  type PlayerDeveloperMaterializeProgressiveFacetRequest,
  type PlayerDeveloperMaterializeProgressiveFacetResponse,
  type PlayerDeveloperGenerateCharacterRequest,
  type PlayerDeveloperGenerateCharacterResponse,
  type PlayerDeveloperCharacterListResponse,
  type PlayerDeveloperGenerateCharacterBatchRequest,
  type PlayerDeveloperGenerateCharacterBatchResponse,
  type PlayerDeveloperActivateCharacterRequest,
  type PlayerDeveloperActivateCharacterResponse,
  type PlayerDeveloperDeleteCharacterResponse,
  type PlayerDeveloperBatchDeleteCharactersRequest,
  type PlayerDeveloperBatchDeleteCharactersResponse,
  type PlayerDeveloperDiscoverCharacterFacetRequest,
  type PlayerDeveloperDiscoverCharacterFacetResponse,
  type PlayerDeveloperTimeResponse,
  type PlayerStateUpdate,
} from "../../../shared/contracts/player";
import { projectWorldLighting } from "../../../shared/rules/worldLighting";
import type { ModelGateway } from "../../modules/model-runtime/contracts";
import type { AppDatabase } from "../../infrastructure/db/client";
import { SimulationRuntimeCoordinator, SimulationRuntimeError } from "../../modules/simulation/runtime/simulationRuntimeCoordinator";
import { DeveloperLifeService, type DeveloperIdentityConfiguration } from "../development/developerLifeService";
import { MovementService } from "../simulation/movementService";
import { PerceptionService } from "../simulation/perceptionService";
import { ObjectInteractionService } from "../simulation/objectInteractionService";
import { ConversationService, type ConversationSubmitObserver } from "../conversation/conversationService";
import { projectNavigation } from "../../modules/simulation/world/navigationProjection";
import { applyRuntimeObjectStates } from "../../modules/simulation/world/runtimeScene";
import {
  projectPlayerConversation,
  projectPlayerLife,
  projectPlayerRuntime,
  projectPlayerSceneObjectDelta,
} from "./playerProjection";
import type { SceneObject } from "../../../shared/contracts/scene";
import { CharacterFacetMaterializer } from "../../modules/simulation/characters/generation/characterFacetMaterializer";
import { CharacterBatchGenerationService } from "../simulation/characterBatchGenerationService";
import { CharacterDraftActivationService } from "../simulation/characterDraftActivationService";
import { CharacterManagementService } from "../simulation/characterManagementService";
import { CharacterFacetDiscoveryService } from "../simulation/characterFacetDiscoveryService";
import { CharacterEventMaterializer } from "../../modules/simulation/characters/events/characterEventMaterializer";
import { WorldHistoryService } from "../simulation/worldHistoryService";
import { WorldEventCommandService } from "../simulation/worldEventCommandService";
import type { AuthoredWorldEventRequest } from "../../../shared/contracts/worldEvent";

export class PlayerClientService {
  private readonly database: AppDatabase;
  private readonly lives: DeveloperLifeService;
  private readonly movement: MovementService;
  private readonly perception: PerceptionService;
  private readonly objects: ObjectInteractionService;
  private readonly conversation: ConversationService;
  private readonly worldHistory: WorldHistoryService;
  private readonly protagonistByLifeId = new Map<string, string>();
  private readonly sceneObjectsByLifeId = new Map<string, SceneObject[]>();

  public constructor(
    database: AppDatabase,
    private readonly runtime: SimulationRuntimeCoordinator,
    identity: DeveloperIdentityConfiguration,
    modelGateway: ModelGateway,
  ) {
    this.database = database;
    this.lives = new DeveloperLifeService(database, runtime, identity);
    this.movement = new MovementService(database, runtime);
    this.perception = new PerceptionService(database, runtime);
    this.objects = new ObjectInteractionService(database, runtime);
    this.conversation = new ConversationService(database, runtime, modelGateway);
    this.worldHistory = new WorldHistoryService(database);
  }

  public async listLives() {
    return this.lives.listLives();
  }

  public characterCatalogs(): PlayerCharacterCatalogsResponse {
    return PlayerCharacterCatalogsResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      catalogs: this.lives.getCharacterCatalogs(),
    });
  }

  public async createLife(request: PlayerCreateLifeRequest): Promise<PlayerCreateLifeResponse> {
    const created = await this.lives.bootstrap(PlayerCreateLifeRequestSchema.parse(request));
    return PlayerCreateLifeResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      life: created.life,
    });
  }

  public async updateCharacterAppearance(
    lifeId: string,
    characterId: string,
    request: PlayerCharacterAppearanceUpdateRequest,
  ): Promise<PlayerCharacterAppearanceUpdateResponse> {
    await this.assertOwnedLife(lifeId);
    const life = await this.lives.findSnapshot(lifeId);
    if (!life || life.life.protagonistCharacterId !== characterId) {
      throw new SimulationRuntimeError("not_found", "普通玩家只能补录自己的可观察外貌");
    }
    const profile = await this.lives.updateCharacterAppearance(lifeId, characterId, request);
    if (!profile) throw new SimulationRuntimeError("not_found", "没有找到需要补录外貌的角色");
    return PlayerCharacterAppearanceUpdateResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      profile,
    });
  }

  public async assertOwnedLife(lifeId: string) {
    if (!(await this.lives.ownsLife(lifeId))) {
      throw new SimulationRuntimeError("not_found", "没有找到这个人生存档");
    }
  }

  public async snapshot(lifeId: string): Promise<PlayerLifeSnapshot> {
    await this.assertOwnedLife(lifeId);
    const [life, runtime, conversationSnapshot] = await Promise.all([
      this.lives.findSnapshot(lifeId),
      this.runtime.getActiveSnapshot(lifeId),
      this.conversation.snapshot(lifeId),
    ]);
    if (!life) throw new SimulationRuntimeError("not_found", "人生存档缺少第一房间快照");
    const protagonistCharacterId = life.life.protagonistCharacterId;
    if (!protagonistCharacterId) throw new SimulationRuntimeError("not_found", "人生存档缺少主角身份");
    this.protagonistByLifeId.set(lifeId, protagonistCharacterId);
    this.sceneObjectsByLifeId.set(lifeId, life.scene.objects);
    const playerRuntime = projectPlayerRuntime(runtime, protagonistCharacterId);
    const fullNavigation = projectNavigation(life.room, applyRuntimeObjectStates(life.scene, runtime.objectStates));
    const { cells: _navigationCells, ...navigation } = fullNavigation;
    const conversation = projectPlayerConversation(conversationSnapshot);
    return PlayerLifeSnapshotSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      serverTime: new Date().toISOString(),
      life: projectPlayerLife({ ...life, clock: runtime.clock }, playerRuntime.objectStates),
      runtime: playerRuntime,
      navigation,
      conversation,
      lighting: projectWorldLighting(runtime.clock.worldTime),
    });
  }

  public async navigationDebug(lifeId: string): Promise<PlayerNavigationDebugResponse> {
    await this.assertOwnedLife(lifeId);
    const [life, runtime] = await Promise.all([
      this.lives.findSnapshot(lifeId),
      this.runtime.getActiveSnapshot(lifeId),
    ]);
    if (!life) throw new SimulationRuntimeError("not_found", "人生存档缺少第一房间快照");
    return PlayerNavigationDebugResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      navigation: projectNavigation(life.room, applyRuntimeObjectStates(life.scene, runtime.objectStates)),
    });
  }

  public async materializeMarkerOrigin(
    lifeId: string,
    characterId: string,
    request: PlayerDeveloperMaterializeMarkerOriginRequest,
  ): Promise<PlayerDeveloperMaterializeMarkerOriginResponse> {
    await this.assertOwnedLife(lifeId);
    const input = PlayerDeveloperMaterializeMarkerOriginRequestSchema.parse(request);
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    const result = await new CharacterFacetMaterializer(this.database).materializeMarkerOrigin({
      lifeId,
      characterId,
      markerId: input.markerId,
      worldTime: runtime.clock.worldTime,
      materializedBy: "developer",
    });
    return PlayerDeveloperMaterializeMarkerOriginResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      facet: result.record,
      created: result.created,
    });
  }

  public async materializeOccupation(
    lifeId: string,
    characterId: string,
  ): Promise<PlayerDeveloperMaterializeOccupationResponse> {
    await this.assertOwnedLife(lifeId);
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    const result = await new CharacterFacetMaterializer(this.database).materializeOccupation({
      lifeId,
      characterId,
      worldTime: runtime.clock.worldTime,
      materializedBy: "developer",
    });
    return PlayerDeveloperMaterializeOccupationResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      facet: result.record,
      created: result.created,
    });
  }

  public async materializeProgressiveFacet(
    lifeId: string,
    characterId: string,
    request: PlayerDeveloperMaterializeProgressiveFacetRequest,
  ): Promise<PlayerDeveloperMaterializeProgressiveFacetResponse> {
    await this.assertOwnedLife(lifeId);
    const input = PlayerDeveloperMaterializeProgressiveFacetRequestSchema.parse(request);
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    const result = input.facetKey === "speech.observable"
      ? await new CharacterFacetMaterializer(this.database).materializeProgressiveFacet({
        lifeId,
        characterId,
        facetKey: input.facetKey,
        worldTime: runtime.clock.worldTime,
        materializedBy: "developer",
      })
      : await new CharacterEventMaterializer(this.database).materializeExperienceFacet({
          lifeId,
          characterId,
          worldTime: runtime.clock.worldTime,
          materializedBy: "developer",
        });
    return PlayerDeveloperMaterializeProgressiveFacetResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      facet: result.record,
      created: result.created,
    });
  }

  public async setDeveloperTimeOfDay(lifeId: string, timeOfDayMinutes: number): Promise<PlayerDeveloperTimeResponse> {
    await this.assertOwnedLife(lifeId);
    const runtime = await this.runtime.setDeveloperTimeOfDay(lifeId, timeOfDayMinutes);
    return PlayerDeveloperTimeResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      clock: runtime.clock,
    });
  }

  public async generateCharacter(
    lifeId: string,
    request: PlayerDeveloperGenerateCharacterRequest,
  ): Promise<PlayerDeveloperGenerateCharacterResponse> {
    await this.assertOwnedLife(lifeId);
    const input = PlayerDeveloperGenerateCharacterRequestSchema.parse(request);
    const character = await this.lives.generateCharacterAt(lifeId, {
      generationSeed: input.generation.mode === "seeded" ? input.generation.seed : null,
      xMeters: input.position.xMeters,
      yMeters: input.position.yMeters,
    });
    return PlayerDeveloperGenerateCharacterResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      character,
      snapshot: await this.snapshot(lifeId),
    });
  }

  public async listDeveloperCharacters(
    lifeId: string,
    offset: number,
    limit: number,
  ): Promise<PlayerDeveloperCharacterListResponse> {
    await this.assertOwnedLife(lifeId);
    const result = await new CharacterManagementService(this.database, this.runtime).list(lifeId, offset, limit);
    return PlayerDeveloperCharacterListResponseSchema.parse({ protocolVersion: PLAYER_PROTOCOL_VERSION, ...result });
  }

  public async generateCharacterBatch(
    lifeId: string,
    request: PlayerDeveloperGenerateCharacterBatchRequest,
  ): Promise<PlayerDeveloperGenerateCharacterBatchResponse> {
    await this.assertOwnedLife(lifeId);
    const specification = PlayerDeveloperGenerateCharacterBatchRequestSchema.parse(request);
    const result = await new CharacterBatchGenerationService(this.database).generate(lifeId, specification);
    return PlayerDeveloperGenerateCharacterBatchResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      batchId: result.batch.id,
      created: result.created,
      characterCount: result.batch.characterIds.length,
      specialCounts: result.specialCounts,
    });
  }

  public async activateDeveloperCharacter(
    lifeId: string,
    characterId: string,
    request: PlayerDeveloperActivateCharacterRequest,
  ): Promise<PlayerDeveloperActivateCharacterResponse> {
    await this.assertOwnedLife(lifeId);
    const input = PlayerDeveloperActivateCharacterRequestSchema.parse(request);
    const result = await new CharacterDraftActivationService(this.database, this.runtime).activate({
      lifeId,
      characterId,
      xMeters: input.position.xMeters,
      yMeters: input.position.yMeters,
      facingDegrees: input.facingDegrees,
    });
    return PlayerDeveloperActivateCharacterResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      ...result,
      snapshot: await this.snapshot(lifeId),
    });
  }

  public async deleteDeveloperCharacter(
    lifeId: string,
    characterId: string,
  ): Promise<PlayerDeveloperDeleteCharacterResponse> {
    await this.assertOwnedLife(lifeId);
    const result = await new CharacterManagementService(this.database, this.runtime).delete(lifeId, characterId);
    return PlayerDeveloperDeleteCharacterResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      ...result,
      snapshot: await this.snapshot(lifeId),
    });
  }

  public async deleteDeveloperCharacters(
    lifeId: string,
    request: PlayerDeveloperBatchDeleteCharactersRequest,
  ): Promise<PlayerDeveloperBatchDeleteCharactersResponse> {
    await this.assertOwnedLife(lifeId);
    const input = PlayerDeveloperBatchDeleteCharactersRequestSchema.parse(request);
    const result = await new CharacterManagementService(this.database, this.runtime)
      .deleteMany(lifeId, input.characterIds);
    return PlayerDeveloperBatchDeleteCharactersResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      ...result,
      snapshot: await this.snapshot(lifeId),
    });
  }

  public async discoverDeveloperCharacterFacet(
    lifeId: string,
    characterId: string,
    request: PlayerDeveloperDiscoverCharacterFacetRequest,
  ): Promise<PlayerDeveloperDiscoverCharacterFacetResponse> {
    await this.assertOwnedLife(lifeId);
    const input = PlayerDeveloperDiscoverCharacterFacetRequestSchema.parse(request);
    const life = await this.lives.findSnapshot(lifeId);
    const observerCharacterId = life?.life.protagonistCharacterId;
    if (!observerCharacterId) throw new SimulationRuntimeError("not_found", "人生存档缺少主角身份");
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    const sourceReference = `developer-acceptance:${input.facetKey}:${characterId}:${runtime.clock.worldTime}`;
    const discovery = new CharacterFacetDiscoveryService(this.database);
    const result = await discovery.discover({
      lifeId,
      observerCharacterId,
      targetCharacterId: characterId,
      worldTime: runtime.clock.worldTime,
      sourceReference,
      sourceKind: "developer_probe",
      facetKey: input.facetKey,
    });
    return PlayerDeveloperDiscoverCharacterFacetResponseSchema.parse({ protocolVersion: PLAYER_PROTOCOL_VERSION, ...result });
  }

  /**
   * WebSocket 订阅完成鉴权后的高频热路径：读取进程内运行态和首次快照缓存的
   * 主角/场景定义；正常帧不查人生、人物、场景或对话，也不重建导航投影。
   * 缓存未命中只允许一次显式回源，随后继续走内存投影。
   */
  public async state(
    lifeId: string,
    knownSceneObjectKeys: ReadonlySet<string> = new Set(),
  ): Promise<PlayerStateUpdate> {
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    let protagonistCharacterId = this.protagonistByLifeId.get(lifeId);
    let sceneObjects = this.sceneObjectsByLifeId.get(lifeId);
    if (!protagonistCharacterId || !sceneObjects) {
      const life = await this.lives.findSnapshot(lifeId);
      protagonistCharacterId = life?.life.protagonistCharacterId ?? undefined;
      if (!protagonistCharacterId) throw new SimulationRuntimeError("not_found", "人生存档缺少主角身份");
      if (!life) throw new SimulationRuntimeError("not_found", "人生存档缺少第一房间快照");
      sceneObjects = life.scene.objects;
      this.protagonistByLifeId.set(lifeId, protagonistCharacterId);
      this.sceneObjectsByLifeId.set(lifeId, sceneObjects);
    }
    const playerRuntime = projectPlayerRuntime(runtime, protagonistCharacterId);
    return PlayerStateUpdateSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      serverTime: new Date().toISOString(),
      runtime: playerRuntime,
      lighting: projectWorldLighting(runtime.clock.worldTime),
      sceneObjectDelta: projectPlayerSceneObjectDelta(sceneObjects, playerRuntime.objectStates, knownSceneObjectKeys),
    });
  }

  public async conversationUpdate(lifeId: string): Promise<PlayerConversationUpdate> {
    return PlayerConversationUpdateSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      conversation: projectPlayerConversation(await this.conversation.snapshot(lifeId)),
    });
  }

  public async execute(
    lifeId: string,
    command: PlayerCommand,
    conversationObserver?: ConversationSubmitObserver,
  ): Promise<PlayerCommandResponse> {
    await this.assertOwnedLife(lifeId);
    switch (command.type) {
      case "connect":
        await this.runtime.connect(lifeId);
        break;
      case "heartbeat":
        await this.runtime.heartbeat(lifeId);
        break;
      case "disconnect":
        await this.runtime.disconnect(lifeId);
        break;
      case "set_time_scale":
        // 正式玩家端只有 0 倍速与空格负责暂停；选择任何倍率时同时退出可能由旧存档保留的交互自动暂停。
        await this.runtime.setClockOptions(lifeId, {
          selectedTimeScale: command.selectedTimeScale,
          autoPauseDuringInteraction: false,
        });
        break;
      case "move":
        await this.movement.start(
          lifeId,
          { ...command.request, idempotencyKey: command.commandId },
          { playerFeedback: "silent" },
        );
        break;
      case "stop_action":
        await this.runtime.stopAction(lifeId, command.actionId);
        break;
      case "stop_character_actions":
        await this.runtime.stopActionsForActor(lifeId, command.actorId);
        break;
      case "recover_character":
        await this.movement.recoverPosition(lifeId, command.actorId);
        break;
      case "inspect_target": {
        const observation = await this.perception.inspectTarget(lifeId, command.request);
        return PlayerCommandResponseSchema.parse({
          protocolVersion: PLAYER_PROTOCOL_VERSION,
          commandId: command.commandId,
          commandType: command.type,
          observation,
        });
      }
      case "search_world_history": {
        const snapshot = await this.snapshot(lifeId);
        const target = command.target;
        const observerCharacterId = snapshot.life.life.protagonistCharacterId;
        if (!observerCharacterId) throw new SimulationRuntimeError("not_found", "人生存档缺少主角身份");
        const history = await this.worldHistory.search({
          lifeId,
          observerCharacterId,
          target,
          observedAtWorldTime: snapshot.runtime.clock.worldTime,
        });
        return PlayerCommandResponseSchema.parse({
          protocolVersion: PLAYER_PROTOCOL_VERSION,
          commandId: command.commandId,
          commandType: command.type,
          history,
        });
      }
      case "look_at":
        await this.perception.lookAt(lifeId, { ...command.request, idempotencyKey: command.commandId });
        break;
      case "face_to":
        await this.objects.faceTo(lifeId, { ...command.request, idempotencyKey: command.commandId });
        break;
      case "object_action":
        await this.objects.startObjectAction(lifeId, { ...command.request, idempotencyKey: command.commandId });
        break;
      case "move_object":
        await this.objects.moveObjectTo(lifeId, { ...command.request, idempotencyKey: command.commandId });
        break;
      case "conversation_submit":
        await this.conversation.submit(
          lifeId,
          { ...command.request, idempotencyKey: command.commandId },
          conversationObserver,
        );
        break;
      case "conversation_cancel":
        await this.conversation.cancelModelByTurnIdempotencyKey(lifeId, command.turnIdempotencyKey);
        break;
    }
    return PlayerCommandResponseSchema.parse({
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      commandId: command.commandId,
      commandType: command.type,
    });
  }

  public async submitAuthoredWorldEvent(lifeId: string, request: AuthoredWorldEventRequest) {
    await this.assertOwnedLife(lifeId);
    return new WorldEventCommandService(this.database).recordAuthored(lifeId, request);
  }

  public async correctWorldEvent(
    lifeId: string,
    eventId: string,
    request: AuthoredWorldEventRequest,
    reason: string,
  ) {
    await this.assertOwnedLife(lifeId);
    return new WorldEventCommandService(this.database).correct(lifeId, eventId, request, reason);
  }

  public async retractWorldEvent(lifeId: string, eventId: string, reason: string) {
    await this.assertOwnedLife(lifeId);
    return new WorldEventCommandService(this.database).retract(lifeId, eventId, reason);
  }
}
