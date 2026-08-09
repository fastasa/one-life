import type { Server as HttpServer, IncomingMessage } from "node:http";

import { ZodError } from "zod";
import { WebSocket, WebSocketServer } from "ws";

import {
  PLAYER_PROTOCOL_VERSION,
  PlayerWebSocketClientMessageSchema,
  PlayerWebSocketServerMessageSchema,
  type PlayerWebSocketServerMessage,
} from "../../shared/contracts/player";
import type { PlayerClientService } from "../application/player/playerClientService";
import type { ServerConfig } from "../config/environment";
import { SimulationRuntimeError } from "../modules/simulation/runtime/simulationRuntimeCoordinator";
import { isAuthorizedPlayerRequest } from "./playerAuth";

type GatewayOptions = {
  server: HttpServer;
  config: ServerConfig;
  playerClientService: PlayerClientService;
};

type ConnectionState = {
  eventSequence: number;
  lifeId: string | null;
  lastStateDigest: string | null;
  lastConversationDigest: string | null;
  lastActiveActionIds: string;
  projectedSceneObjectKeys: Set<string>;
  refreshTimer: NodeJS.Timeout | null;
  sendingSnapshot: boolean;
  sendingState: boolean;
  sendingConversation: boolean;
};

type OutboundPlayerMessage = PlayerWebSocketServerMessage extends infer TMessage
  ? TMessage extends { eventSequence: number }
    ? Omit<TMessage, "eventSequence">
    : never
  : never;

const stateDigest = (state: Awaited<ReturnType<PlayerClientService["state"]>>) => JSON.stringify({
  runtime: state.runtime,
  lighting: state.lighting,
  sceneObjectDelta: state.sceneObjectDelta,
});
const conversationDigest = (update: Awaited<ReturnType<PlayerClientService["conversationUpdate"]>>) =>
  JSON.stringify(update.conversation);
const activeActionIds = (state: Awaited<ReturnType<PlayerClientService["state"]>>) =>
  state.runtime.actions.map((action) => action.id).sort().join("|");

const describeError = (error: unknown) => {
  if (error instanceof ZodError) return { code: "INVALID_REQUEST", message: "WebSocket 消息不符合玩家协议" };
  if (error instanceof SimulationRuntimeError) {
    if ((error.details as { reason?: unknown } | undefined)?.reason === "invalid_start") {
      return { code: "CHARACTER_POSITION_BLOCKED", message: error.message };
    }
    return { code: error.kind === "not_found" ? "NOT_FOUND" : "CONFLICT", message: error.message };
  }
  return { code: "INTERNAL_ERROR", message: "世界连接发生未处理错误" };
};

export const attachPlayerWebSocket = ({ server, config, playerClientService }: GatewayOptions) => {
  const webSocketServer = new WebSocketServer({ noServer: true });
  const upgrade = (request: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    if (url.pathname !== "/api/player/events") return;
    if (!isAuthorizedPlayerRequest(request, config)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit("connection", webSocket, request);
    });
  };
  server.on("upgrade", upgrade);

  webSocketServer.on("connection", (webSocket) => {
    const state: ConnectionState = {
      eventSequence: 0,
      lifeId: null,
      lastStateDigest: null,
      lastConversationDigest: null,
      lastActiveActionIds: "",
      projectedSceneObjectKeys: new Set(),
      refreshTimer: null,
      sendingSnapshot: false,
      sendingState: false,
      sendingConversation: false,
    };
    const send = (message: OutboundPlayerMessage) => {
      if (webSocket.readyState !== WebSocket.OPEN) return;
      state.eventSequence += 1;
      const parsed = PlayerWebSocketServerMessageSchema.parse({ ...message, eventSequence: state.eventSequence });
      webSocket.send(JSON.stringify(parsed));
    };
    const sendError = (error: unknown, commandId: string | null = null) => {
      const exposed = describeError(error);
      if (exposed.code === "INTERNAL_ERROR") console.error("玩家 WebSocket 未处理错误", error);
      send({ type: "error", protocolVersion: PLAYER_PROTOCOL_VERSION, code: exposed.code, message: exposed.message, commandId });
    };
    const sendConversationUpdate = async (force = false) => {
      if (!state.lifeId || state.sendingConversation) return;
      state.sendingConversation = true;
      try {
        const update = await playerClientService.conversationUpdate(state.lifeId);
        const digest = conversationDigest(update);
        if (force || digest !== state.lastConversationDigest) {
          state.lastConversationDigest = digest;
          send({ type: "conversation_update", protocolVersion: PLAYER_PROTOCOL_VERSION, update });
        }
      } catch (error) {
        sendError(error);
      } finally {
        state.sendingConversation = false;
      }
    };
    const sendStateUpdate = async (force = false) => {
      if (!state.lifeId || state.sendingState) return;
      state.sendingState = true;
      try {
        const update = await playerClientService.state(state.lifeId, state.projectedSceneObjectKeys);
        const digest = stateDigest(update);
        const nextActiveActionIds = activeActionIds(update);
        const actionSetChanged = nextActiveActionIds !== state.lastActiveActionIds;
        state.lastActiveActionIds = nextActiveActionIds;
        if (force || digest !== state.lastStateDigest) {
          state.lastStateDigest = digest;
          send({ type: "state_update", protocolVersion: PLAYER_PROTOCOL_VERSION, state: update });
          for (const objectKey of update.sceneObjectDelta.removals) state.projectedSceneObjectKeys.delete(objectKey);
          for (const object of update.sceneObjectDelta.upserts) state.projectedSceneObjectKeys.add(object.key);
        }
        // 行动开始/结束时才同步会话，避免为了行动消息每秒读取完整会话历史。
        if (actionSetChanged) void sendConversationUpdate();
      } catch (error) {
        sendError(error);
      } finally {
        state.sendingState = false;
      }
    };
    const sendSnapshot = async (resumeAccepted: boolean) => {
      if (!state.lifeId || state.sendingSnapshot) return;
      state.sendingSnapshot = true;
      try {
        const snapshot = await playerClientService.snapshot(state.lifeId);
        state.lastStateDigest = stateDigest({
          protocolVersion: PLAYER_PROTOCOL_VERSION,
          serverTime: snapshot.serverTime,
          runtime: snapshot.runtime,
          lighting: snapshot.lighting,
          sceneObjectDelta: { upserts: [], removals: [] },
        });
        state.lastConversationDigest = JSON.stringify(snapshot.conversation);
        state.lastActiveActionIds = snapshot.runtime.actions.map((action) => action.id).sort().join("|");
        state.projectedSceneObjectKeys = new Set(snapshot.life.scene.objects.map((object) => object.key));
        send({ type: "snapshot", protocolVersion: PLAYER_PROTOCOL_VERSION, resumeAccepted, snapshot });
      } catch (error) {
        sendError(error);
      } finally {
        state.sendingSnapshot = false;
      }
    };
    const startRefresh = () => {
      if (state.refreshTimer) clearInterval(state.refreshTimer);
      // 50ms 只检查进程内轻量运行态；正式世界仍按 100ms 固定步推进，
      // 相同摘要不会发送，因此通常形成约 10Hz 的网络锚点。
      state.refreshTimer = setInterval(() => void sendStateUpdate(), 50);
      state.refreshTimer.unref();
    };

    webSocket.on("message", (raw) => {
      void (async () => {
        let commandId: string | null = null;
        try {
          const message = PlayerWebSocketClientMessageSchema.parse(JSON.parse(raw.toString("utf8")));
          if (message.type === "ping") {
            send({ type: "pong", protocolVersion: PLAYER_PROTOCOL_VERSION, clientTime: message.clientTime, serverTime: new Date().toISOString() });
            return;
          }
          if (message.type === "subscribe") {
            await playerClientService.assertOwnedLife(message.lifeId);
            state.lifeId = message.lifeId;
            await playerClientService.execute(message.lifeId, {
              type: "connect",
              protocolVersion: PLAYER_PROTOCOL_VERSION,
              commandId: crypto.randomUUID(),
            });
            await sendSnapshot(false);
            startRefresh();
            return;
          }
          commandId = message.command.commandId;
          if (state.lifeId !== message.lifeId) {
            throw new SimulationRuntimeError("conflict", "命令人生与当前订阅不一致，请先重新同步");
          }
          const response = await playerClientService.execute(
            message.lifeId,
            message.command,
            message.command.type === "conversation_submit" ? {
              onProgress: (event) => {
                send({
                  type: "conversation_progress",
                  protocolVersion: PLAYER_PROTOCOL_VERSION,
                  commandId: message.command.commandId,
                  ...event,
                });
                // 感知和玩家发言已经正式提交后立即推送，不必等模型回复完成。
                if (event.phase === "generating") void sendConversationUpdate(true);
              },
              onReplyPreview: (event) => send({
                type: "conversation_reply_preview",
                protocolVersion: PLAYER_PROTOCOL_VERSION,
                commandId: message.command.commandId,
                ...event,
              }),
            } : undefined,
          );
          send({ type: "command_result", protocolVersion: PLAYER_PROTOCOL_VERSION, response });
          if (message.command.type !== "inspect_target" && message.command.type !== "search_world_history") {
            await sendStateUpdate(true);
          }
          if (["conversation_submit", "conversation_cancel"].includes(message.command.type)) {
            await sendConversationUpdate(true);
          }
        } catch (error) {
          sendError(error, commandId);
        }
      })();
    });

    webSocket.on("close", () => {
      if (state.refreshTimer) clearInterval(state.refreshTimer);
      if (state.lifeId) {
        void playerClientService.execute(state.lifeId, {
          type: "disconnect",
          protocolVersion: PLAYER_PROTOCOL_VERSION,
          commandId: crypto.randomUUID(),
        }).catch((error: unknown) => console.error("玩家 WebSocket 断开后的运行时清理失败", error));
      }
    });
    webSocket.on("error", (error) => {
      console.error("玩家 WebSocket 连接错误", error);
    });
  });

  return {
    activeConnectionCount: () => webSocketServer.clients.size,
    close: () => new Promise<void>((resolve) => {
      server.off("upgrade", upgrade);
      // 本地玩家窗口可能已经被系统直接关闭，不能等待一个永远不会回来的关闭握手。
      for (const client of webSocketServer.clients) client.terminate();
      webSocketServer.close(() => resolve());
    }),
  };
};
