import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";

import { startOneLifeServer } from "../../server/http/serverRuntime";
import { LocalEmbeddedPostgres } from "../database/embeddedPostgres";

const reservePort = () => new Promise<number>((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      reject(new Error("无法分配隔离验收端口"));
      return;
    }
    const port = address.port;
    server.close((error) => error ? reject(error) : resolvePort(port));
  });
});

const serverPort = await reservePort();
let databasePort = await reservePort();
while (databasePort === serverPort) databasePort = await reservePort();
const runId = `${Date.now()}-${process.pid}`;
const databaseDirectory = resolve(`var/postgres/world-entity-feedback-${runId}`);
const outputDirectory = resolve("var/godot/world-entity-feedback");
const userDirectory = resolve(outputDirectory, `user-${runId}`);
const logPath = resolve(outputDirectory, "current.log");
const screenshotPath = resolve("var/godot/world-entity-flow.png");
const heldRingScreenshotPath = resolve("var/godot/held-ring-appearance.png");
const characterObservationScreenshotPath = resolve("var/godot/character-observation.png");
const characterAppearanceEditorScreenshotPath = resolve("var/godot/character-appearance-editor.png");
const concealedInventoryScreenshotPath = resolve("var/godot/concealed-inventory.png");
const godotPath = resolve("tools/godot/4.7.1/Godot_v4.7.1-stable_win64.exe");
const databasePassword = randomBytes(32).toString("base64url");
const playerToken = randomBytes(32).toString("base64url");
mkdirSync(resolve(userDirectory, "AppData/Roaming"), { recursive: true });
mkdirSync(resolve(userDirectory, "AppData/Local"), { recursive: true });
rmSync(logPath, { force: true });
rmSync(screenshotPath, { force: true });
rmSync(heldRingScreenshotPath, { force: true });
rmSync(characterObservationScreenshotPath, { force: true });
rmSync(characterAppearanceEditorScreenshotPath, { force: true });
rmSync(concealedInventoryScreenshotPath, { force: true });

if (!existsSync(godotPath)) throw new Error(`缺少锁定的 Godot：${godotPath}`);

const postgres = new LocalEmbeddedPostgres({
  databaseDirectory,
  port: databasePort,
  user: "one_life_feedback",
  password: databasePassword,
  database: "one_life_feedback",
  persistent: false,
  verbose: process.env.ONE_LIFE_TEST_POSTGRES_VERBOSE === "true",
});
let serverRuntime: Awaited<ReturnType<typeof startOneLifeServer>> | null = null;
let player: ReturnType<typeof spawn> | null = null;
let phase = "初始化隔离 PostgreSQL";
let primaryFailure: unknown = null;
try {
  await postgres.start();
  process.env.APP_ENV = "test";
  process.env.HOST = "127.0.0.1";
  process.env.PORT = String(serverPort);
  process.env.DATABASE_URL = postgres.connectionString;
  process.env.ENABLE_DEVELOPER_IDENTITY = "false";
  process.env.ENABLE_PLAYER_CLIENT = "true";
  process.env.ENABLE_LOCAL_PLAYER_BOOTSTRAP = "true";
  process.env.PLAYER_CLIENT_TOKEN = playerToken;
  process.env.PLAYER_USER_ID = "00000000-0000-4000-8000-000000000001";
  process.env.PLAYER_DISPLAY_NAME = "世界实体反馈验收玩家";
  process.env.MODEL_PROVIDER = "disabled";
  process.env.MODEL_CONFIG_KEY_PATH = resolve(outputDirectory, `model-runtime-${runId}.key`);
  process.env.WEB_DIST_PATH = resolve("var/non-existent-web-dist");
  phase = "启动 One Life 验收服务";
  serverRuntime = await startOneLifeServer();

  phase = "运行 Godot 世界实体动作链";
  const startedAt = Date.now();
  player = spawn(godotPath, [
    "--path", resolve("clients/godot"),
    "--log-file", logPath,
    "--script", "res://tests/integration_world_entity.gd",
  ], {
    cwd: resolve("clients/godot"),
    windowsHide: false,
    env: {
      ...process.env,
      APPDATA: resolve(userDirectory, "AppData/Roaming"),
      LOCALAPPDATA: resolve(userDirectory, "AppData/Local"),
      USERPROFILE: userDirectory,
      ONE_LIFE_SERVER_URL: serverRuntime.url,
      ONE_LIFE_PLAYER_TOKEN: playerToken,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  player.stdout?.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
  player.stderr?.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
  const exitCode = await Promise.race([
    new Promise<number | null>((resolveExit, reject) => {
      player?.once("error", reject);
      player?.once("exit", resolveExit);
    }),
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error("真实 Godot 世界实体反馈验收在 300 秒内没有结束")), 300_000).unref();
    }),
  ]);
  if (exitCode !== 0) throw new Error(`真实 Godot 验收失败（exit ${exitCode}）\n${output}`);
  const log = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
  if (!output.includes("GODOT_WORLD_ENTITY_OK") && !log.includes("GODOT_WORLD_ENTITY_OK")) {
    throw new Error(`真实 Godot 验收缺少成功标记\n${output}\n${log}`);
  }
  if (/SCRIPT ERROR|Parse Error|Invalid call/u.test(`${output}\n${log}`)) {
    throw new Error(`真实 Godot 验收出现脚本错误\n${output}\n${log}`);
  }
  if (!existsSync(screenshotPath) || statSync(screenshotPath).mtimeMs < startedAt) {
    throw new Error("真实 Godot 验收没有生成本轮画面证据");
  }
  if (!existsSync(heldRingScreenshotPath) || statSync(heldRingScreenshotPath).mtimeMs < startedAt) {
    throw new Error("真实 Godot 验收没有生成本轮手持戒指画面证据");
  }
  if (!existsSync(characterObservationScreenshotPath) || statSync(characterObservationScreenshotPath).mtimeMs < startedAt) {
    throw new Error("真实 Godot 验收没有生成本轮人物观察画面证据");
  }
  if (!existsSync(characterAppearanceEditorScreenshotPath) || statSync(characterAppearanceEditorScreenshotPath).mtimeMs < startedAt) {
    throw new Error("真实 Godot 验收没有生成本轮角色外貌补录画面证据");
  }
  if (!existsSync(concealedInventoryScreenshotPath) || statSync(concealedInventoryScreenshotPath).mtimeMs < startedAt) {
    throw new Error("真实 Godot 验收没有生成本轮正式库存与视觉遮挡分离证据");
  }
  console.log(JSON.stringify({
    worldEntityFeedback: true,
    screenshotPath,
    heldRingScreenshotPath,
    characterObservationScreenshotPath,
    characterAppearanceEditorScreenshotPath,
    concealedInventoryScreenshotPath,
    logPath,
    serverPort,
    databasePort,
  }));
} catch (error) {
  primaryFailure = error;
  const detail = error instanceof Error
    ? `${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ""}`
    : JSON.stringify(error) ?? String(error);
  throw new Error(`真实 Godot 世界实体反馈验收失败于“${phase}”\n${detail}`, { cause: error });
} finally {
  if (player && player.exitCode === null) player.kill();
  try {
    await serverRuntime?.close("world_entity_feedback_verification");
    await postgres.stop();
  } catch (cleanupError) {
    if (primaryFailure === null) throw cleanupError;
    console.error("真实 Godot 验收清理失败：", cleanupError);
  }
}
