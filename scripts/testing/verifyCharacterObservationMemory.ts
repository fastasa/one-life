import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";

import { DeveloperLifeService } from "../../server/application/development/developerLifeService";
import { startOneLifeServer } from "../../server/http/serverRuntime";
import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import { CharacterSpatialRepository } from "../../server/modules/simulation/characters/repositories/characterSpatialRepository";
import {
  CHARACTER_IDENTITY_RECOGNITION_RULES_VERSION,
  recognizeCharacterIdentity,
} from "../../server/modules/simulation/perception/characterIdentityRecognition";
import { CharacterObservationMemoryRepository } from "../../server/modules/simulation/perception/repositories/characterObservationMemoryRepository";
import { SimulationRuntimeCoordinator } from "../../server/modules/simulation/runtime/simulationRuntimeCoordinator";
import { LocalEmbeddedPostgres } from "../database/embeddedPostgres";

const reservePort = () => new Promise<number>((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      reject(new Error("无法为人物观察记忆验收分配端口"));
      return;
    }
    server.close((error) => error ? reject(error) : resolvePort(address.port));
  });
});

const serverPort = await reservePort();
let databasePort = await reservePort();
while (databasePort === serverPort) databasePort = await reservePort();
const runId = `${Date.now()}-${process.pid}`;
const outputDirectory = resolve("var/godot/character-observation-memory");
const manifestPath = resolve(outputDirectory, "manifest.json");
const resultPath = resolve(outputDirectory, "result.json");
const screenshotPath = resolve(outputDirectory, "remembered-far-character-card.png");
const logPath = resolve(outputDirectory, "godot.log");
const godotPath = resolve("tools/godot/4.7.1/Godot_v4.7.1-stable_win64.exe");
if (!existsSync(godotPath)) throw new Error(`缺少锁定的 Godot 可执行文件：${godotPath}`);
if (!outputDirectory.replaceAll("\\", "/").endsWith("var/godot/character-observation-memory")) {
  throw new Error("人物观察记忆验收输出目录越界");
}
rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });

const playerToken = randomBytes(32).toString("base64url");
const playerUserId = randomUUID();
const postgres = new LocalEmbeddedPostgres({
  databaseDirectory: resolve(`var/postgres/character-observation-memory-${runId}`),
  port: databasePort,
  user: "one_life_character_observation_memory",
  password: randomBytes(32).toString("base64url"),
  database: "one_life_character_observation_memory",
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
    displayName: "人物观察记忆验收玩家",
    kind: "player",
  }).bootstrap({
    lifeName: "人物观察记忆验收人生",
    characters: [
      {
        creationMode: "random_generated",
        controlMode: "player_direct",
        generationSeed: "character-observation-memory-player",
        name: "观察者",
        sexAtBirth: "female",
        startingAgeYears: 28,
        anchorDomainKeys: [],
        forcedComponentKeys: [],
      },
      {
        creationMode: "random_generated",
        controlMode: "autonomous",
        generationSeed: "character-observation-memory-target",
        name: "远处的人",
        sexAtBirth: "male",
        startingAgeYears: 33,
        anchorDomainKeys: [],
        forcedComponentKeys: ["trace.manual_hand_wear"],
      },
    ],
  });
  const observer = created.characters.find((character) => character.control.controlMode === "player_direct");
  const target = created.characters.find((character) => character.control.controlMode === "autonomous");
  if (!observer || !target) throw new Error("人物观察记忆验收缺少观察者或目标");
  const farSpatial = { ...target.spatial, xMeters: 8.2, yMeters: 1.5 };
  await new CharacterSpatialRepository(setupDatabase.db).saveMany([farSpatial]);
  const observedCharacterIdentity = recognizeCharacterIdentity(target, created.clock.worldTime);
  await new CharacterObservationMemoryRepository(setupDatabase.db).recognize({
    observerCharacterId: observer.identity.id,
    targetCharacterId: target.identity.id,
    observedCharacterIdentity,
    recognizedAtWorldTime: created.clock.worldTime,
    rulesVersion: CHARACTER_IDENTITY_RECOGNITION_RULES_VERSION,
  });
  writeFileSync(manifestPath, `${JSON.stringify({
    lifeId: created.life.id,
    observerCharacterId: observer.identity.id,
    targetCharacterId: target.identity.id,
    observedCharacterIdentity,
    screenshotPath,
    resultPath,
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
  process.env.ENABLE_LOCAL_PLAYER_BOOTSTRAP = "false";
  process.env.PLAYER_CLIENT_TOKEN = playerToken;
  process.env.PLAYER_USER_ID = playerUserId;
  process.env.PLAYER_DISPLAY_NAME = "人物观察记忆验收玩家";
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
    "--script", "res://tests/integration_character_observation_memory.gd",
  ], {
    cwd: resolve("clients/godot"),
    windowsHide: true,
    env: {
      ...process.env,
      APPDATA: resolve(userDirectory, "AppData/Roaming"),
      LOCALAPPDATA: resolve(userDirectory, "AppData/Local"),
      USERPROFILE: userDirectory,
      ONE_LIFE_SERVER_URL: serverRuntime.url,
      ONE_LIFE_PLAYER_TOKEN: playerToken,
      ONE_LIFE_CHARACTER_OBSERVATION_MEMORY_MANIFEST: manifestPath,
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
      setTimeout(() => reject(new Error("人物观察记忆真实 Godot 验收在 90 秒内没有结束")), 90_000).unref();
    }),
  ]);
  godot = null;
  if (exitCode !== 0) throw new Error(`人物观察记忆真实 Godot 验收失败（exit ${exitCode}）\n${godotOutput}`);
  if (!existsSync(resultPath)) throw new Error("人物观察记忆真实 Godot 验收没有结果文件");
  const result = JSON.parse(readFileSync(resultPath, "utf8")) as { ok?: boolean; tier?: string };
  if (result.ok !== true || result.tier !== "far") {
    throw new Error(`人物观察记忆真实 Godot 结果不完整：${JSON.stringify(result)}`);
  }
  if (!existsSync(screenshotPath) || statSync(screenshotPath).size < 10_000) {
    throw new Error(`人物观察记忆窄窗截图缺失或为空：${screenshotPath}`);
  }
  console.log(JSON.stringify({
    godotCharacterObservationMemory: true,
    lifeId: created.life.id,
    targetCharacterId: target.identity.id,
    observedCharacterIdentity,
    tier: result.tier,
    screenshotPath,
    resultPath,
  }));
} finally {
  if (godot && godot.exitCode === null) godot.kill();
  await serverRuntime?.close("character_observation_memory_verification").catch(() => undefined);
  await setupRuntime?.stop().catch(() => undefined);
  await setupDatabase?.close().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
}
