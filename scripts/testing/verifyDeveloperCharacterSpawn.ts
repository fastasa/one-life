import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";

import { DeveloperLifeService } from "../../server/application/development/developerLifeService";
import { startOneLifeServer } from "../../server/http/serverRuntime";
import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import { SimulationRuntimeCoordinator } from "../../server/modules/simulation/runtime/simulationRuntimeCoordinator";
import { LocalEmbeddedPostgres } from "../database/embeddedPostgres";

const reservePort = () => new Promise<number>((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      reject(new Error("无法为开发者生成角色验收分配端口"));
      return;
    }
    server.close((error) => error ? reject(error) : resolvePort(address.port));
  });
});

const serverPort = await reservePort();
let databasePort = await reservePort();
while (databasePort === serverPort) databasePort = await reservePort();
const runId = `${Date.now()}-${process.pid}`;
const outputDirectory = resolve("var/godot/developer-character-spawn");
const manifestPath = resolve(outputDirectory, "manifest.json");
const resultPath = resolve(outputDirectory, "result.json");
const generationScreenshotPath = resolve(outputDirectory, "00-generation-options.png");
const placementScreenshotPath = resolve(outputDirectory, "01-placement-cursor.png");
const generatedScreenshotPath = resolve(outputDirectory, "02-generated-character.png");
const logPath = resolve(outputDirectory, "godot.log");
const expectedSeed = "godot-developer-character-seed-v1";
const expectedPosition = { xMeters: 2, yMeters: 3 };
const godotPath = resolve("tools/godot/4.7.1/Godot_v4.7.1-stable_win64.exe");
if (!existsSync(godotPath)) throw new Error(`缺少锁定的 Godot 可执行文件：${godotPath}`);
if (!outputDirectory.replaceAll("\\", "/").endsWith("var/godot/developer-character-spawn")) {
  throw new Error("开发者生成角色验收输出目录越界");
}
rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });

const playerToken = randomBytes(32).toString("base64url");
const playerUserId = randomUUID();
const postgres = new LocalEmbeddedPostgres({
  databaseDirectory: resolve(`var/postgres/developer-character-spawn-${runId}`),
  port: databasePort,
  user: "one_life_developer_character_spawn",
  password: randomBytes(32).toString("base64url"),
  database: "one_life_developer_character_spawn",
  persistent: false,
  verbose: process.env.ONE_LIFE_TEST_POSTGRES_VERBOSE === "true",
});

let setupDatabase: ReturnType<typeof createDatabaseRuntime> | null = null;
let setupRuntime: SimulationRuntimeCoordinator | null = null;
let serverRuntime: Awaited<ReturnType<typeof startOneLifeServer>> | null = null;
let godot: ReturnType<typeof spawn> | null = null;
try {
  await postgres.start();
  setupDatabase = createDatabaseRuntime(postgres.connectionString);
  await migrateDatabase(setupDatabase.db);
  setupRuntime = new SimulationRuntimeCoordinator(setupDatabase.db);
  const created = await new DeveloperLifeService(setupDatabase.db, setupRuntime, {
    userId: playerUserId,
    displayName: "开发者生成角色验收玩家",
    kind: "player",
  }).bootstrap({
    lifeName: "开发者生成角色验收人生",
    characters: [
      {
        creationMode: "random_generated",
        controlMode: "player_direct",
        generationSeed: "developer-character-spawn-player",
        name: "验收玩家",
        sexAtBirth: "female",
        startingAgeYears: 28,
        anchorDomainKeys: [],
        forcedComponentKeys: [],
      },
      {
        creationMode: "random_generated",
        controlMode: "autonomous",
        generationSeed: "developer-character-spawn-companion",
        name: "验收同伴",
        sexAtBirth: "male",
        startingAgeYears: 33,
        anchorDomainKeys: [],
        forcedComponentKeys: [],
      },
    ],
  });
  writeFileSync(manifestPath, `${JSON.stringify({
    lifeId: created.life.id,
    initialCharacterCount: 2,
    expectedSeed,
    expectedPosition,
    resultPath,
    generationScreenshotPath,
    placementScreenshotPath,
    generatedScreenshotPath,
  }, null, 2)}\n`, "utf8");
  await setupRuntime.stop();
  setupRuntime = null;
  await setupDatabase.close();
  setupDatabase = null;

  process.env.APP_ENV = "test";
  process.env.HOST = "127.0.0.1";
  process.env.PORT = String(serverPort);
  process.env.DATABASE_URL = postgres.connectionString;
  process.env.ENABLE_DEVELOPER_IDENTITY = "false";
  process.env.ENABLE_PLAYER_CLIENT = "true";
  process.env.ENABLE_LOCAL_PLAYER_BOOTSTRAP = "true";
  process.env.PLAYER_CLIENT_TOKEN = playerToken;
  process.env.PLAYER_USER_ID = playerUserId;
  process.env.PLAYER_DISPLAY_NAME = "开发者生成角色验收玩家";
  process.env.MODEL_PROVIDER = "disabled";
  process.env.MODEL_CONFIG_KEY_PATH = resolve(outputDirectory, `model-runtime-${runId}.key`);
  process.env.WEB_DIST_PATH = resolve("var/non-existent-web-dist");
  serverRuntime = await startOneLifeServer();

  const userDirectory = resolve(outputDirectory, `user-${runId}`);
  const preferenceDirectory = resolve(userDirectory, "AppData/Roaming/Godot/app_userdata/One Life");
  mkdirSync(preferenceDirectory, { recursive: true });
  mkdirSync(resolve(userDirectory, "AppData/Local"), { recursive: true });
  writeFileSync(resolve(preferenceDirectory, "player_preferences.cfg"), `[session]\n\nlast_life_id="${created.life.id}"\n`, "utf8");
  godot = spawn(godotPath, [
    "--path", resolve("clients/godot"),
    "--log-file", logPath,
    "--script", "res://tests/integration_developer_character_spawn.gd",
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
      ONE_LIFE_DEVELOPER_CHARACTER_SPAWN_MANIFEST: manifestPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let godotOutput = "";
  godot.stdout?.on("data", (chunk: Buffer) => { godotOutput += chunk.toString("utf8"); });
  godot.stderr?.on("data", (chunk: Buffer) => { godotOutput += chunk.toString("utf8"); });
  const exitCode = await Promise.race([
    new Promise<number | null>((resolveExit, reject) => {
      godot?.once("error", reject);
      godot?.once("exit", resolveExit);
    }),
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error("开发者生成角色真实 Godot 验收在 90 秒内没有结束")), 90_000).unref();
    }),
  ]);
  godot = null;
  if (exitCode !== 0) throw new Error(`开发者生成角色真实 Godot 验收失败（exit ${exitCode}）\n${godotOutput}`);
  if (!existsSync(resultPath)) throw new Error("开发者生成角色真实 Godot 验收没有结果文件");
  const result = JSON.parse(readFileSync(resultPath, "utf8")) as {
    ok?: boolean;
    seed?: string;
    characterCount?: number;
    position?: { xMeters?: number; yMeters?: number };
  };
  if (result.ok !== true || result.seed !== expectedSeed || result.characterCount !== 3
    || result.position?.xMeters !== expectedPosition.xMeters || result.position?.yMeters !== expectedPosition.yMeters) {
    throw new Error(`开发者生成角色真实 Godot 结果不完整：${JSON.stringify(result)}`);
  }
  for (const screenshotPath of [generationScreenshotPath, placementScreenshotPath, generatedScreenshotPath]) {
    if (!existsSync(screenshotPath) || statSync(screenshotPath).size < 10_000) {
      throw new Error(`开发者生成角色验收截图缺失或为空：${screenshotPath}`);
    }
  }
  console.log(JSON.stringify({
    godotDeveloperCharacterSpawn: true,
    lifeId: created.life.id,
    seed: expectedSeed,
    position: expectedPosition,
    characterCount: 3,
    screenshotCount: 3,
    resultPath,
    manifestPath,
  }));
} finally {
  if (godot && godot.exitCode === null) godot.kill();
  await serverRuntime?.close("developer_character_spawn_verification").catch(() => undefined);
  await setupRuntime?.stop().catch(() => undefined);
  await setupDatabase?.close().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
}
