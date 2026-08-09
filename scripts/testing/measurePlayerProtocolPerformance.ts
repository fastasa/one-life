import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { WebSocket } from "ws";

import { PLAYER_PROTOCOL_VERSION } from "../../shared/contracts/player";

const serverUrl = process.env.ONE_LIFE_SERVER_URL?.trim() || "http://127.0.0.1:4310";
const tokenPath = resolve(process.env.ONE_LIFE_PLAYER_CLIENT_TOKEN_PATH ?? "var/secrets/player-client-token");
const token = readFileSync(tokenPath, "utf8").trim();
if (token.length < 32) throw new Error("玩家性能测量令牌无效");

const headers = { Authorization: `Bearer ${token}` };
const livesResponse = await fetch(`${serverUrl}/api/player/lives`, { headers });
if (!livesResponse.ok) throw new Error(`读取人生列表失败：HTTP ${livesResponse.status}`);
const lives = await livesResponse.json() as { lives?: Array<{ id?: string }> };
const lifeId = lives.lives?.[0]?.id;
if (!lifeId) throw new Error("没有可用于性能测量的人生存档");

const socketUrl = serverUrl.replace(/^http:/u, "ws:").replace(/^https:/u, "wss:") + "/api/player/events";
const socket = new WebSocket(socketUrl, { headers });
const startedAt = performance.now();
const stateSizes: number[] = [];
const stateTimes: number[] = [];
let initialSnapshotBytes = 0;
let initialSnapshotMilliseconds = 0;
const heartbeatCommandId = crypto.randomUUID();
let heartbeatStartedAt = 0;
let heartbeatCommandMilliseconds = 0;

const result = await new Promise<{
  initialSnapshotBytes: number;
  initialSnapshotMilliseconds: number;
  stateSizes: number[];
  stateTimes: number[];
  heartbeatCommandMilliseconds: number;
}>((resolvePromise, reject) => {
  const timeout = setTimeout(() => reject(new Error("15 秒内没有收到足够的玩家状态更新")), 15_000);
  socket.once("open", () => {
    socket.send(JSON.stringify({
      type: "subscribe",
      protocolVersion: PLAYER_PROTOCOL_VERSION,
      lifeId,
      lastEventSequence: null,
    }));
  });
  socket.on("message", (raw) => {
    const bytes = Buffer.isBuffer(raw) ? raw.byteLength : Buffer.byteLength(raw.toString());
    const message = JSON.parse(raw.toString()) as { type?: string };
    if (message.type === "snapshot" && initialSnapshotBytes === 0) {
      initialSnapshotBytes = bytes;
      initialSnapshotMilliseconds = performance.now() - startedAt;
      heartbeatStartedAt = performance.now();
      socket.send(JSON.stringify({
        type: "command",
        lifeId,
        command: {
          protocolVersion: PLAYER_PROTOCOL_VERSION,
          commandId: heartbeatCommandId,
          type: "heartbeat",
        },
      }));
    }
    if (message.type === "command_result"
      && (message as { response?: { commandId?: string } }).response?.commandId === heartbeatCommandId) {
      heartbeatCommandMilliseconds = performance.now() - heartbeatStartedAt;
    }
    if (message.type !== "state_update") return;
    stateSizes.push(bytes);
    stateTimes.push(performance.now());
    if (stateSizes.length < 20) return;
    clearTimeout(timeout);
    socket.close(1000, "performance_complete");
    resolvePromise({
      initialSnapshotBytes,
      initialSnapshotMilliseconds,
      stateSizes,
      stateTimes,
      heartbeatCommandMilliseconds,
    });
  });
  socket.once("error", reject);
});

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const intervals = result.stateTimes.slice(1).map((time, index) => time - result.stateTimes[index]!);
const summary = {
  protocolVersion: PLAYER_PROTOCOL_VERSION,
  initialSnapshotBytes: result.initialSnapshotBytes,
  initialSnapshotMilliseconds: Number(result.initialSnapshotMilliseconds.toFixed(2)),
  heartbeatCommandMilliseconds: Number(result.heartbeatCommandMilliseconds.toFixed(2)),
  stateUpdateSamples: result.stateSizes.length,
  stateUpdateAverageBytes: Number(average(result.stateSizes).toFixed(2)),
  stateUpdateMaximumBytes: Math.max(...result.stateSizes),
  stateUpdateAverageIntervalMilliseconds: Number(average(intervals).toFixed(2)),
};
console.log(JSON.stringify(summary, null, 2));
if (summary.stateUpdateMaximumBytes > 20 * 1024) {
  throw new Error(`玩家动态事件超过 20 KiB 性能预算：${summary.stateUpdateMaximumBytes}`);
}
