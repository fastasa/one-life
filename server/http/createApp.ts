import { existsSync } from "node:fs";
import { resolve } from "node:path";

import express, { type RequestHandler } from "express";
import { z } from "zod";

import {
  BootstrapDevelopmentLifeRequestSchema,
  DevelopmentLifeSnapshotSchema,
  LifeSummaryListSchema,
} from "../../shared/contracts/life";
import type { HealthResponse, ReadinessResponse } from "../../shared/contracts/http";
import { CharacterCatalogsSchema } from "../../shared/contracts/character";
import { NavigationProjectionSchema } from "../../shared/contracts/navigation";
import {
  SetAutomaticPauseReasonRequestSchema,
  SetWorldClockOptionsRequestSchema,
  SimulationRuntimeHeartbeatSchema,
  SimulationRuntimeSnapshotSchema,
  StartDevelopmentActionRequestSchema,
  RunningActionSchema,
  StartMovementRequestSchema,
} from "../../shared/contracts/simulation";
import { DeveloperLifeService } from "../application/development/developerLifeService";
import type { ServerConfig } from "../config/environment";
import type { DatabaseRuntime } from "../infrastructure/db/client";
import { SimulationRuntimeCoordinator, SimulationRuntimeError } from "../modules/simulation/runtime/simulationRuntimeCoordinator";
import { MovementService } from "../application/simulation/movementService";
import { PerceptionService } from "../application/simulation/perceptionService";
import { ObjectInteractionService } from "../application/simulation/objectInteractionService";
import {
  LookAtRequestSchema,
  LookAtResponseSchema,
  PerceptionSnapshotSchema,
  SpeechResponseSchema,
  StartSpeechRequestSchema,
} from "../../shared/contracts/perception";
import {
  FaceToRequestSchema,
  ObjectActionResponseSchema,
  StartObjectMovementRequestSchema,
  StartObjectActionRequestSchema,
  TriggerFirstRoomAlarmRequestSchema,
  WorldAlertResponseSchema,
} from "../../shared/contracts/interaction";
import { AppError, errorHandler, notFoundHandler, requestIdOf } from "./errors";
import { requestIdMiddleware } from "./requestId";
import {
  CancelConversationModelRequestSchema,
  CancelConversationModelResponseSchema,
  ConversationSnapshotSchema,
  RetryConversationTurnRequestSchema,
  SubmitConversationEntryRequestSchema,
  SubmitConversationEntryResponseSchema,
} from "../../shared/contracts/conversation";
import type { ModelGateway } from "../modules/model-runtime/contracts";
import { DisabledModelGateway } from "../modules/model-runtime/openAiCompatibleGateway";
import { ConversationService } from "../application/conversation/conversationService";
import {
  DeleteModelProviderPresetResponseSchema,
  ModelCatalogRequestSchema,
  ModelCatalogResponseSchema,
  ModelConnectionTestResponseSchema,
  ModelRuntimeSettingsSnapshotSchema,
  PlayerModelSettingsResponseSchema,
  PLAYER_MODEL_PROVIDER_TEMPLATES,
  SavePlayerModelConfigurationRequestSchema,
  SaveModelProviderPresetRequestSchema,
  UpdateModelUsageSettingRequestSchema,
} from "../../shared/contracts/modelRuntime";
import type { ModelRuntimeManager } from "../modules/model-runtime/modelRuntimeManager";
import {
  PlayerCommandResponseSchema,
  PlayerCommandSchema,
  PlayerCreateLifeRequestSchema,
  PlayerCreateLifeResponseSchema,
  PlayerCharacterCatalogsResponseSchema,
  PlayerLocalSessionResponseSchema,
  PlayerLifeListResponseSchema,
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
  PlayerDeveloperTimeRequestSchema,
  PlayerDeveloperTimeResponseSchema,
  PLAYER_PROTOCOL_VERSION,
} from "../../shared/contracts/player";
import { PlayerClientService } from "../application/player/playerClientService";
import { isLoopbackAddress, requirePlayerClient } from "./playerAuth";
import {
  AuthoredWorldEventRequestSchema,
  CorrectWorldEventRequestSchema,
  RetractWorldEventRequestSchema,
  WorldEventMutationResponseSchema,
} from "../../shared/contracts/worldEvent";

const asyncRoute = (handler: RequestHandler): RequestHandler =>
  (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };

export type HttpApplicationDependencies = {
  config: ServerConfig;
  database: DatabaseRuntime;
  simulationRuntime: SimulationRuntimeCoordinator;
  modelGateway?: ModelGateway;
  modelRuntimeSettings?: ModelRuntimeManager;
};

export const createHttpApp = ({
  config,
  database,
  simulationRuntime,
  modelGateway = new DisabledModelGateway(),
  modelRuntimeSettings,
}: HttpApplicationDependencies) => {
  const app = express();
  app.disable("x-powered-by");
  app.use(requestIdMiddleware);
  app.use(express.json({ limit: "64kb", strict: true }));

  app.get("/api/health", (_request, response) => {
    const body: HealthResponse = {
      status: "ok",
      service: "one-life",
      requestId: requestIdOf(response),
    };
    response.json(body);
  });

  app.get(
    "/api/ready",
    asyncRoute(async (_request, response) => {
      try {
        await database.checkConnection();
      } catch {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "PostgreSQL 当前不可用");
      }
      const body: ReadinessResponse = {
        status: "ready",
        database: "postgresql",
        requestId: requestIdOf(response),
      };
      response.json(body);
    }),
  );

  if (config.developerIdentity.enabled) {
    const developerLifeService = new DeveloperLifeService(database.db, simulationRuntime, {
      userId: config.developerIdentity.userId,
      displayName: config.developerIdentity.displayName,
    });
    const movementService = new MovementService(database.db, simulationRuntime);
    const perceptionService = new PerceptionService(database.db, simulationRuntime);
    const objectInteractionService = new ObjectInteractionService(database.db, simulationRuntime);
    const conversationService = new ConversationService(database.db, simulationRuntime, modelGateway);
    const ensureOwnedLife = async (lifeId: string) => {
      if (!(await developerLifeService.ownsLife(lifeId))) {
        throw new AppError(404, "NOT_FOUND", "没有找到这个人生存档");
      }
    };
    const runtimeCall = async <T>(operation: () => Promise<T>): Promise<T> => {
      try {
        return await operation();
      } catch (error) {
        if (error instanceof SimulationRuntimeError) {
          throw new AppError(
            error.kind === "not_found" ? 404 : 409,
            error.kind === "not_found" ? "NOT_FOUND" : "CONFLICT",
            error.message,
            error.details,
          );
        }
        throw error;
      }
    };

    app.get(
      "/api/developer/session",
      asyncRoute(async (_request, response) => {
        const identity = await developerLifeService.ensureIdentity();
        response.json(identity);
      }),
    );

    app.get("/api/developer/catalogs/characters", (_request, response) => {
      response.json(CharacterCatalogsSchema.parse(developerLifeService.getCharacterCatalogs()));
    });

    if (modelRuntimeSettings) {
      app.get("/api/developer/model-settings", (_request, response) => {
        response.json(ModelRuntimeSettingsSnapshotSchema.parse(modelRuntimeSettings.snapshot()));
      });

      app.put(
        "/api/developer/model-presets",
        asyncRoute(async (request, response) => {
          const input = SaveModelProviderPresetRequestSchema.parse(request.body);
          response.json(ModelRuntimeSettingsSnapshotSchema.parse(await modelRuntimeSettings.savePreset(input)));
        }),
      );

      app.delete(
        "/api/developer/model-presets/:presetId",
        asyncRoute(async (request, response) => {
          const presetId = z.uuid().parse(request.params.presetId);
          await modelRuntimeSettings.deletePreset(presetId);
          response.json(DeleteModelProviderPresetResponseSchema.parse({ deleted: true }));
        }),
      );

      app.put(
        "/api/developer/model-usages/:pipeline",
        asyncRoute(async (request, response) => {
          const body = UpdateModelUsageSettingRequestSchema.parse({
            ...request.body,
            pipeline: request.params.pipeline,
          });
          response.json(ModelRuntimeSettingsSnapshotSchema.parse(await modelRuntimeSettings.saveUsage(body)));
        }),
      );

      app.post(
        "/api/developer/model-catalog",
        asyncRoute(async (request, response) => {
          const input = ModelCatalogRequestSchema.parse(request.body);
          response.json(ModelCatalogResponseSchema.parse(await modelRuntimeSettings.listModels(input)));
        }),
      );

      app.post(
        "/api/developer/model-connection-test",
        asyncRoute(async (request, response) => {
          const input = ModelCatalogRequestSchema.parse(request.body);
          response.json(ModelConnectionTestResponseSchema.parse(await modelRuntimeSettings.testConnection(input)));
        }),
      );
    }

    app.post(
      "/api/developer/lives",
      asyncRoute(async (request, response) => {
        const input = BootstrapDevelopmentLifeRequestSchema.parse(request.body);
        const snapshot = await developerLifeService.bootstrap(input);
        response.status(201).json(DevelopmentLifeSnapshotSchema.parse(snapshot));
      }),
    );

    app.get(
      "/api/developer/lives",
      asyncRoute(async (_request, response) => {
        response.json(LifeSummaryListSchema.parse(await developerLifeService.listLives()));
      }),
    );

    app.get(
      "/api/lives/:lifeId",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        const snapshot = await developerLifeService.findSnapshot(lifeId);
        if (!snapshot) throw new AppError(404, "NOT_FOUND", "没有找到这个人生存档");
        const runtime = await simulationRuntime.getSnapshot(lifeId);
        response.json(DevelopmentLifeSnapshotSchema.parse({ ...snapshot, clock: runtime.clock }));
      }),
    );

    app.post(
      "/api/lives/:lifeId/runtime/connect",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        response.json(SimulationRuntimeSnapshotSchema.parse(await runtimeCall(() => simulationRuntime.connect(lifeId))));
      }),
    );

    app.post(
      "/api/lives/:lifeId/runtime/heartbeat",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const projectionVersion = z.coerce.number().int().nonnegative().default(0)
          .parse(request.query.projectionVersion);
        response.json(SimulationRuntimeHeartbeatSchema.parse(
          await runtimeCall(() => simulationRuntime.heartbeatProjection(lifeId, projectionVersion)),
        ));
      }),
    );

    app.post(
      "/api/lives/:lifeId/runtime/disconnect",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        response.json(SimulationRuntimeSnapshotSchema.parse(await runtimeCall(() => simulationRuntime.disconnect(lifeId))));
      }),
    );

    app.get(
      "/api/lives/:lifeId/runtime",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        response.json(SimulationRuntimeSnapshotSchema.parse(await runtimeCall(() => simulationRuntime.getSnapshot(lifeId))));
      }),
    );

    app.patch(
      "/api/lives/:lifeId/clock",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = SetWorldClockOptionsRequestSchema.parse(request.body);
        response.json(SimulationRuntimeSnapshotSchema.parse(await runtimeCall(() => simulationRuntime.setClockOptions(lifeId, input))));
      }),
    );

    app.put(
      "/api/lives/:lifeId/clock/automatic-pause",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = SetAutomaticPauseReasonRequestSchema.parse(request.body);
        response.json(SimulationRuntimeSnapshotSchema.parse(await runtimeCall(() => simulationRuntime.setAutomaticPauseReason(lifeId, input.reason, input.active))));
      }),
    );

    app.post(
      "/api/lives/:lifeId/actions",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = StartDevelopmentActionRequestSchema.parse(request.body);
        const action = await runtimeCall(() => simulationRuntime.startDevelopmentAction(lifeId, input));
        response.status(201).json(RunningActionSchema.parse(action));
      }),
    );

    app.post(
      "/api/lives/:lifeId/actions/:actionId/stop",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        const actionId = z.uuid().parse(request.params.actionId);
        await ensureOwnedLife(lifeId);
        response.json(RunningActionSchema.parse(await runtimeCall(() => simulationRuntime.stopAction(lifeId, actionId))));
      }),
    );

    app.post(
      "/api/lives/:lifeId/movements",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = StartMovementRequestSchema.parse(request.body);
        const action = await runtimeCall(() => movementService.start(lifeId, input));
        response.status(201).json(RunningActionSchema.parse(action));
      }),
    );

    app.post(
      "/api/lives/:lifeId/perception/look-at",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = LookAtRequestSchema.parse(request.body);
        response.status(201).json(LookAtResponseSchema.parse(
          await runtimeCall(() => perceptionService.lookAt(lifeId, input)),
        ));
      }),
    );

    app.post(
      "/api/lives/:lifeId/speech",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = StartSpeechRequestSchema.parse(request.body);
        const speech = SpeechResponseSchema.parse(await runtimeCall(() => perceptionService.speak(lifeId, input)));
        await runtimeCall(() => conversationService.recordExternalSpeech(lifeId, input, speech));
        response.status(201).json(speech);
      }),
    );

    app.get(
      "/api/lives/:lifeId/characters/:characterId/perception-snapshots",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        const characterId = z.uuid().parse(request.params.characterId);
        await ensureOwnedLife(lifeId);
        response.json(z.array(PerceptionSnapshotSchema).parse(
          await runtimeCall(() => perceptionService.recentSnapshots(lifeId, characterId)),
        ));
      }),
    );

    app.post(
      "/api/lives/:lifeId/facing",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = FaceToRequestSchema.parse(request.body);
        response.status(201).json(RunningActionSchema.parse(
          await runtimeCall(() => objectInteractionService.faceTo(lifeId, input)),
        ));
      }),
    );

    app.post(
      "/api/lives/:lifeId/object-actions",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = StartObjectActionRequestSchema.parse(request.body);
        response.status(201).json(ObjectActionResponseSchema.parse(
          await runtimeCall(() => objectInteractionService.startObjectAction(lifeId, input)),
        ));
      }),
    );

    app.post(
      "/api/lives/:lifeId/object-movements",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = StartObjectMovementRequestSchema.parse(request.body);
        response.status(201).json(ObjectActionResponseSchema.parse(
          await runtimeCall(() => objectInteractionService.moveObjectTo(lifeId, input)),
        ));
      }),
    );

    app.post(
      "/api/lives/:lifeId/world-events/first-room-alarm",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = TriggerFirstRoomAlarmRequestSchema.parse(request.body);
        const alert = WorldAlertResponseSchema.parse(
          await runtimeCall(() => perceptionService.triggerFirstRoomAlarm(lifeId, input.eventId)),
        );
        await runtimeCall(() => conversationService.recordWorldAlert(lifeId, alert));
        response.status(201).json(alert);
      }),
    );

    app.get(
      "/api/lives/:lifeId/conversation",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        response.json(ConversationSnapshotSchema.parse(
          await runtimeCall(() => conversationService.snapshot(lifeId)),
        ));
      }),
    );

    app.post(
      "/api/lives/:lifeId/conversation/entries",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = SubmitConversationEntryRequestSchema.parse(request.body);
        response.status(201).json(SubmitConversationEntryResponseSchema.parse(
          await runtimeCall(() => conversationService.submit(lifeId, input)),
        ));
      }),
    );


    app.post(
      "/api/lives/:lifeId/conversation/turns/:turnId/retry-model",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        const turnId = z.uuid().parse(request.params.turnId);
        await ensureOwnedLife(lifeId);
        const input = RetryConversationTurnRequestSchema.parse(request.body);
        response.json(ConversationSnapshotSchema.parse(
          await runtimeCall(() => conversationService.retryRoleReply(lifeId, turnId, input.idempotencyKey)),
        ));
      }),
    );

    app.post(
      "/api/lives/:lifeId/conversation/cancel-model",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        await ensureOwnedLife(lifeId);
        const input = CancelConversationModelRequestSchema.parse(request.body);
        response.json(CancelConversationModelResponseSchema.parse(
          await runtimeCall(() => conversationService.cancelModelByTurnIdempotencyKey(lifeId, input.turnIdempotencyKey)),
        ));
      }),
    );

    app.get(
      "/api/lives/:lifeId/rooms/:roomId/navigation",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        const roomId = z.uuid().parse(request.params.roomId);
        const projection = await developerLifeService.findNavigationProjection(lifeId, roomId);
        if (!projection) throw new AppError(404, "NOT_FOUND", "没有找到这个房间的导航投影");
        response.json(NavigationProjectionSchema.parse(projection));
      }),
    );
  }

  if (config.playerClient.enabled) {
    const playerClientService = new PlayerClientService(
      database.db,
      simulationRuntime,
      {
        userId: config.playerClient.userId,
        displayName: config.playerClient.displayName,
        kind: "player",
      },
      modelGateway,
    );
    const playerRuntimeCall = async <T>(operation: () => Promise<T>): Promise<T> => {
      try {
        return await operation();
      } catch (error) {
        if (error instanceof SimulationRuntimeError) {
          throw new AppError(
            error.kind === "not_found" ? 404 : 409,
            error.kind === "not_found" ? "NOT_FOUND" : "CONFLICT",
            error.message,
            error.details,
          );
        }
        throw error;
      }
    };
    const requireLocalPlayerCapability = (request: Parameters<RequestHandler>[0]) => {
      if (!config.playerClient.localBootstrapEnabled || !isLoopbackAddress(request.socket.remoteAddress)) {
        throw new AppError(404, "NOT_FOUND", "本机玩家配置能力未启用");
      }
    };

    app.post("/api/player/local-session", (request, response) => {
      if (!config.playerClient.localBootstrapEnabled || !config.playerClient.token) {
        throw new AppError(404, "NOT_FOUND", "本地玩家免登录入口未启用");
      }
      if (!isLoopbackAddress(request.socket.remoteAddress)) {
        throw new AppError(403, "FORBIDDEN", "本地玩家免登录入口只接受本机连接");
      }
      response.setHeader("Cache-Control", "no-store");
      response.json(PlayerLocalSessionResponseSchema.parse({
        protocolVersion: PLAYER_PROTOCOL_VERSION,
        accessToken: config.playerClient.token,
      }));
    });

    app.use("/api/player", requirePlayerClient(config));

    app.get(
      "/api/player/lives",
      asyncRoute(async (_request, response) => {
        response.json(PlayerLifeListResponseSchema.parse({
          protocolVersion: PLAYER_PROTOCOL_VERSION,
          lives: await playerClientService.listLives(),
        }));
      }),
    );

    app.get("/api/player/catalogs/characters", (_request, response) => {
      response.json(PlayerCharacterCatalogsResponseSchema.parse(playerClientService.characterCatalogs()));
    });

    app.get("/api/player/model-settings", (request, response) => {
      requireLocalPlayerCapability(request);
      if (!modelRuntimeSettings) throw new AppError(404, "NOT_FOUND", "模型配置服务未启用");
      response.setHeader("Cache-Control", "no-store");
      response.json(PlayerModelSettingsResponseSchema.parse({
        templates: PLAYER_MODEL_PROVIDER_TEMPLATES,
        settings: modelRuntimeSettings.snapshot(),
      }));
    });

    app.put(
      "/api/player/model-configuration",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        if (!modelRuntimeSettings) throw new AppError(404, "NOT_FOUND", "模型配置服务未启用");
        const input = SavePlayerModelConfigurationRequestSchema.parse(request.body);
        response.setHeader("Cache-Control", "no-store");
        response.json(PlayerModelSettingsResponseSchema.parse({
          templates: PLAYER_MODEL_PROVIDER_TEMPLATES,
          settings: await modelRuntimeSettings.savePlayerConfiguration(input),
        }));
      }),
    );

    app.post(
      "/api/player/model-catalog",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        if (!modelRuntimeSettings) throw new AppError(404, "NOT_FOUND", "模型配置服务未启用");
        const input = ModelCatalogRequestSchema.parse(request.body);
        response.json(ModelCatalogResponseSchema.parse(await modelRuntimeSettings.listModels(input)));
      }),
    );

    app.post(
      "/api/player/model-connection-test",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        if (!modelRuntimeSettings) throw new AppError(404, "NOT_FOUND", "模型配置服务未启用");
        const input = ModelCatalogRequestSchema.parse(request.body);
        response.json(ModelConnectionTestResponseSchema.parse(await modelRuntimeSettings.testConnection(input)));
      }),
    );

    app.post(
      "/api/player/lives",
      asyncRoute(async (request, response) => {
        const input = PlayerCreateLifeRequestSchema.parse(request.body);
        response.status(201).json(PlayerCreateLifeResponseSchema.parse(
          await playerRuntimeCall(() => playerClientService.createLife(input)),
        ));
      }),
    );

    app.put(
      "/api/player/lives/:lifeId/characters/:characterId/appearance",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        const characterId = z.uuid().parse(request.params.characterId);
        response.json(await playerRuntimeCall(() => playerClientService.updateCharacterAppearance(
          lifeId,
          characterId,
          request.body,
        )));
      }),
    );

    app.get(
      "/api/player/lives/:lifeId/snapshot",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        response.json(PlayerLifeSnapshotSchema.parse(
          await playerRuntimeCall(() => playerClientService.snapshot(lifeId)),
        ));
      }),
    );

    app.get(
      "/api/player/lives/:lifeId/developer/navigation",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        response.json(PlayerNavigationDebugResponseSchema.parse(
          await playerRuntimeCall(() => playerClientService.navigationDebug(lifeId)),
        ));
      }),
    );

    app.put(
      "/api/player/lives/:lifeId/developer/time",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const input = PlayerDeveloperTimeRequestSchema.parse(request.body);
        response.json(PlayerDeveloperTimeResponseSchema.parse(
          await playerRuntimeCall(() => playerClientService.setDeveloperTimeOfDay(lifeId, input.timeOfDayMinutes)),
        ));
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/characters",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const input = PlayerDeveloperGenerateCharacterRequestSchema.parse(request.body);
        response.status(201).json(PlayerDeveloperGenerateCharacterResponseSchema.parse(
          await playerRuntimeCall(() => playerClientService.generateCharacter(lifeId, input)),
        ));
      }),
    );

    app.get(
      "/api/player/lives/:lifeId/developer/managed-characters",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const query = z.object({
          offset: z.coerce.number().int().nonnegative().default(0),
          limit: z.coerce.number().int().min(1).max(100).default(20),
        }).parse(request.query);
        response.json(PlayerDeveloperCharacterListResponseSchema.parse(
          await playerRuntimeCall(() => playerClientService.listDeveloperCharacters(lifeId, query.offset, query.limit)),
        ));
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/character-batches",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const input = PlayerDeveloperGenerateCharacterBatchRequestSchema.parse(request.body);
        const result = await playerRuntimeCall(() => playerClientService.generateCharacterBatch(lifeId, input));
        response.status(result.created ? 201 : 200).json(
          PlayerDeveloperGenerateCharacterBatchResponseSchema.parse(result),
        );
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/managed-characters/:characterId/activate",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const characterId = z.uuid().parse(request.params.characterId);
        const input = PlayerDeveloperActivateCharacterRequestSchema.parse(request.body);
        const result = await playerRuntimeCall(() => playerClientService.activateDeveloperCharacter(lifeId, characterId, input));
        response.status(result.created ? 201 : 200).json(PlayerDeveloperActivateCharacterResponseSchema.parse(result));
      }),
    );

    app.delete(
      "/api/player/lives/:lifeId/developer/managed-characters/:characterId",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const characterId = z.uuid().parse(request.params.characterId);
        response.json(PlayerDeveloperDeleteCharacterResponseSchema.parse(
          await playerRuntimeCall(() => playerClientService.deleteDeveloperCharacter(lifeId, characterId)),
        ));
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/managed-characters/batch-delete",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const input = PlayerDeveloperBatchDeleteCharactersRequestSchema.parse(request.body);
        response.json(PlayerDeveloperBatchDeleteCharactersResponseSchema.parse(
          await playerRuntimeCall(() => playerClientService.deleteDeveloperCharacters(lifeId, input)),
        ));
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/managed-characters/:characterId/discover-facet",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const characterId = z.uuid().parse(request.params.characterId);
        const input = PlayerDeveloperDiscoverCharacterFacetRequestSchema.parse(request.body);
        const result = await playerRuntimeCall(() => playerClientService.discoverDeveloperCharacterFacet(lifeId, characterId, input));
        response.status(result.facetCreated ? 201 : 200).json(
          PlayerDeveloperDiscoverCharacterFacetResponseSchema.parse(result),
        );
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/characters/:characterId/marker-origins",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const characterId = z.uuid().parse(request.params.characterId);
        const input = PlayerDeveloperMaterializeMarkerOriginRequestSchema.parse(request.body);
        response.status(201).json(PlayerDeveloperMaterializeMarkerOriginResponseSchema.parse(
          await playerRuntimeCall(() => playerClientService.materializeMarkerOrigin(
            lifeId,
            characterId,
            input,
          )),
        ));
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/characters/:characterId/occupation",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const characterId = z.uuid().parse(request.params.characterId);
        const result = await playerRuntimeCall(() => playerClientService.materializeOccupation(lifeId, characterId));
        response.status(result.created ? 201 : 200).json(
          PlayerDeveloperMaterializeOccupationResponseSchema.parse(result),
        );
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/characters/:characterId/facets/:facetKey",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const characterId = z.uuid().parse(request.params.characterId);
        const input = PlayerDeveloperMaterializeProgressiveFacetRequestSchema.parse({
          facetKey: request.params.facetKey,
        });
        const result = await playerRuntimeCall(() => playerClientService.materializeProgressiveFacet(
          lifeId,
          characterId,
          input,
        ));
        response.status(result.created ? 201 : 200).json(
          PlayerDeveloperMaterializeProgressiveFacetResponseSchema.parse(result),
        );
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/world-events",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const input = AuthoredWorldEventRequestSchema.parse(request.body);
        const result = await playerRuntimeCall(() => playerClientService.submitAuthoredWorldEvent(lifeId, input));
        response.status(result.created ? 201 : 200).json(WorldEventMutationResponseSchema.parse({
          event: result.record,
          created: result.created,
        }));
      }),
    );

    app.put(
      "/api/player/lives/:lifeId/developer/world-events/:eventId",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const eventId = z.uuid().parse(request.params.eventId);
        const input = CorrectWorldEventRequestSchema.parse(request.body);
        const event = await playerRuntimeCall(() => playerClientService.correctWorldEvent(
          lifeId, eventId, input.replacement, input.reason,
        ));
        response.json(WorldEventMutationResponseSchema.parse({ event, created: true }));
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/developer/world-events/:eventId/retract",
      asyncRoute(async (request, response) => {
        requireLocalPlayerCapability(request);
        const lifeId = z.uuid().parse(request.params.lifeId);
        const eventId = z.uuid().parse(request.params.eventId);
        const input = RetractWorldEventRequestSchema.parse(request.body);
        const event = await playerRuntimeCall(() => playerClientService.retractWorldEvent(lifeId, eventId, input.reason));
        response.json(WorldEventMutationResponseSchema.parse({ event, created: false }));
      }),
    );

    app.post(
      "/api/player/lives/:lifeId/commands",
      asyncRoute(async (request, response) => {
        const lifeId = z.uuid().parse(request.params.lifeId);
        const command = PlayerCommandSchema.parse(request.body);
        response.json(PlayerCommandResponseSchema.parse(
          await playerRuntimeCall(() => playerClientService.execute(lifeId, command)),
        ));
      }),
    );
  }

  if (existsSync(config.webDistPath)) {
    app.use(express.static(config.webDistPath, { index: false, fallthrough: true }));
    app.get(/^(?!\/api(?:\/|$)).*/, (_request, response) => {
      response.sendFile(resolve(config.webDistPath, "index.html"));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};
