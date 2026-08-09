import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";

import { DeveloperLifeService } from "../../server/application/development/developerLifeService";
import { startOneLifeServer } from "../../server/http/serverRuntime";
import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import { CharacterFacetMaterializer } from "../../server/modules/simulation/characters/generation/characterFacetMaterializer";
import { SkillFacetMaterializer } from "../../server/modules/simulation/characters/generation/skillFacetMaterializer";
import { SKILL_DEFINITIONS } from "../../server/modules/simulation/characters/skillCatalog";
import { SoundEventRepository } from "../../server/modules/simulation/perception/repositories/soundEventRepository";
import { createMovementSoundEvent } from "../../server/modules/simulation/perception/movementSound";
import { SimulationRuntimeCoordinator } from "../../server/modules/simulation/runtime/simulationRuntimeCoordinator";
import { LocalEmbeddedPostgres } from "../database/embeddedPostgres";
import { CHARACTER_ACCEPTANCE_SEEDS } from "./characterAcceptanceFixtures";

const reservePort = () => new Promise<number>((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      reject(new Error("无法为十角色 Godot 验收分配端口"));
      return;
    }
    server.close((error) => error ? reject(error) : resolvePort(address.port));
  });
});

const serverPort = await reservePort();
let databasePort = await reservePort();
while (databasePort === serverPort) databasePort = await reservePort();
const runId = `${Date.now()}-${process.pid}`;
const outputDirectory = resolve("var/godot/character-showcase");
const manifestPath = resolve(outputDirectory, "manifest.json");
const resultPath = resolve(outputDirectory, "result.json");
const godotPath = resolve("tools/godot/4.7.1/Godot_v4.7.1-stable_win64.exe");
if (!godotPath.endsWith("Godot_v4.7.1-stable_win64.exe") || !existsSync(godotPath)) {
  throw new Error(`缺少锁定的 Godot 可执行文件：${godotPath}`);
}
if (!outputDirectory.replaceAll("\\", "/").endsWith("var/godot/character-showcase")) {
  throw new Error("十角色 Godot 验收输出目录越界");
}
rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });

const databasePassword = randomBytes(32).toString("base64url");
const playerToken = randomBytes(32).toString("base64url");
const playerUserId = randomUUID();
const postgres = new LocalEmbeddedPostgres({
  databaseDirectory: resolve(`var/postgres/character-showcase-${runId}`),
  port: databasePort,
  user: "one_life_character_showcase",
  password: databasePassword,
  database: "one_life_character_showcase",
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
  const lifeService = new DeveloperLifeService(setupDatabase.db, setupRuntime, {
    userId: playerUserId,
    displayName: "十角色 Godot 验收玩家",
    kind: "player",
  });
  const facetMaterializer = new CharacterFacetMaterializer(setupDatabase.db);
  const skillMaterializer = new SkillFacetMaterializer(setupDatabase.db);
  const soundRepository = new SoundEventRepository(setupDatabase.db);
  const samples: Array<{
    ordinal: number;
    lifeId: string;
    characterId: string;
    name: string;
    occupation: string;
    screenshotPath: string;
  }> = [];

  for (const [index, seed] of CHARACTER_ACCEPTANCE_SEEDS.entries()) {
    const created = await lifeService.bootstrap({
      lifeName: `十角色展示 ${index + 1}`,
      characters: [
        {
          creationMode: "random_generated",
          controlMode: "player_direct",
          generationSeed: seed,
          anchorDomainKeys: [],
          forcedComponentKeys: [],
        },
        {
          creationMode: "random_generated",
          controlMode: "autonomous",
          generationSeed: `showcase-companion-${index + 1}`,
          anchorDomainKeys: [],
          forcedComponentKeys: [],
        },
      ],
    });
    const character = created.characters.find((entry) => entry.control.controlMode === "player_direct");
    if (!character || character.profile.appearance?.version !== 2) throw new Error(`展示种子 ${seed} 没有生成主角外貌 v2`);
    const occupation = await facetMaterializer.materializeOccupation({
      lifeId: created.life.id,
      characterId: character.identity.id,
      worldTime: created.clock.worldTime,
      materializedBy: "developer",
    });
    for (const marker of character.profile.appearance.markers) {
      if (!marker.originFacetKey) continue;
      await facetMaterializer.materializeMarkerOrigin({
        lifeId: created.life.id,
        characterId: character.identity.id,
        markerId: marker.markerId,
        worldTime: created.clock.worldTime,
        materializedBy: "developer",
      });
    }
    for (const skill of SKILL_DEFINITIONS) {
      await skillMaterializer.materialize({
        lifeId: created.life.id,
        characterId: character.identity.id,
        skillKey: skill.key,
        worldTime: created.clock.worldTime,
        materializedBy: "developer",
      });
    }
    await soundRepository.create(createMovementSoundEvent({
      lifeId: created.life.id,
      roomId: character.spatial.roomId,
      actorId: character.identity.id,
      position: { xMeters: character.spatial.xMeters, yMeters: character.spatial.yMeters },
      mode: index % 3 === 0 ? "run" : "walk",
      speedMetersPerSecond: index % 3 === 0 ? 3.4 : 1.2,
      durationWorldSeconds: 300,
      dominantSurfaceKey: "indoor.wood",
      carriedObjectKeys: ["worn_jacket", "small_ring"],
      worldTime: created.clock.worldTime,
      realTime: new Date().toISOString(),
    }));
    const occupationPayload = occupation.record.payload as { displayName?: unknown };
    const occupationName = String(occupationPayload.displayName ?? "");
    if (!occupationName) throw new Error(`展示种子 ${seed} 的职业分面缺少名称`);
    samples.push({
      ordinal: index + 1,
      lifeId: created.life.id,
      characterId: character.identity.id,
      name: character.identity.name,
      occupation: occupationName,
      screenshotPath: resolve(outputDirectory, `${String(index + 1).padStart(2, "0")}-character.png`),
    });
  }
  if (new Set(samples.map((entry) => entry.name)).size !== 10 || new Set(samples.map((entry) => entry.occupation)).size !== 10) {
    throw new Error("十角色 Godot 验收种子没有保持姓名与职业 10/10 唯一");
  }
  writeFileSync(manifestPath, `${JSON.stringify({ outputDirectory, resultPath, samples }, null, 2)}\n`, "utf8");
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
  process.env.PLAYER_DISPLAY_NAME = "十角色 Godot 验收玩家";
  process.env.MODEL_PROVIDER = "disabled";
  process.env.MODEL_CONFIG_KEY_PATH = resolve(outputDirectory, `model-runtime-${runId}.key`);
  process.env.WEB_DIST_PATH = resolve("var/non-existent-web-dist");
  serverRuntime = await startOneLifeServer();

  const checked: unknown[] = [];
  for (const sample of samples) {
    const sampleKey = String(sample.ordinal).padStart(2, "0");
    const sampleUserDirectory = resolve(outputDirectory, `user-${sampleKey}-${runId}`);
    const sampleResultPath = resolve(outputDirectory, `result-${sampleKey}.json`);
    const sampleLogPath = resolve(outputDirectory, `godot-${sampleKey}.log`);
    const preferenceDirectory = resolve(sampleUserDirectory, "AppData/Roaming/Godot/app_userdata/One Life");
    mkdirSync(preferenceDirectory, { recursive: true });
    mkdirSync(resolve(sampleUserDirectory, "AppData/Local"), { recursive: true });
    writeFileSync(
      resolve(preferenceDirectory, "player_preferences.cfg"),
      `[session]\n\nlast_life_id=\"${sample.lifeId}\"\n`,
      "utf8",
    );
    godot = spawn(godotPath, [
      "--path", resolve("clients/godot"),
      "--log-file", sampleLogPath,
      "--script", "res://tests/integration_character_showcase.gd",
    ], {
      cwd: resolve("clients/godot"),
      windowsHide: false,
      env: {
        ...process.env,
        APPDATA: resolve(sampleUserDirectory, "AppData/Roaming"),
        LOCALAPPDATA: resolve(sampleUserDirectory, "AppData/Local"),
        USERPROFILE: sampleUserDirectory,
        ONE_LIFE_SERVER_URL: serverRuntime.url,
        ONE_LIFE_PLAYER_TOKEN: playerToken,
        ONE_LIFE_CHARACTER_SHOWCASE_MANIFEST: manifestPath,
        ONE_LIFE_CHARACTER_SHOWCASE_ORDINAL: String(sample.ordinal),
        ONE_LIFE_CHARACTER_SHOWCASE_RESULT: sampleResultPath,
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
        setTimeout(() => reject(new Error(`第 ${sample.ordinal} 名角色真实 Godot 验收在 60 秒内没有结束`)), 60_000).unref();
      }),
    ]);
    godot = null;
    if (exitCode !== 0) throw new Error(`第 ${sample.ordinal} 名角色真实 Godot 验收失败（exit ${exitCode}）\n${godotOutput}`);
    if (!existsSync(sampleResultPath)) throw new Error(`第 ${sample.ordinal} 名角色没有写入 Godot 结果文件`);
    const sampleResult = JSON.parse(readFileSync(sampleResultPath, "utf8")) as { ok?: boolean; checked?: unknown[] };
    if (sampleResult.ok !== true || sampleResult.checked?.length !== 1) {
      throw new Error(`第 ${sample.ordinal} 名角色真实 Godot 结果不完整：${JSON.stringify(sampleResult)}`);
    }
    checked.push(sampleResult.checked[0]);
  }
  writeFileSync(resultPath, `${JSON.stringify({ ok: true, checked }, null, 2)}\n`, "utf8");
  for (const sample of samples) {
    if (!existsSync(sample.screenshotPath) || statSync(sample.screenshotPath).size < 10_000) {
      throw new Error(`十角色真实 Godot 验收截图缺失或为空：${sample.screenshotPath}`);
    }
  }
  console.log(JSON.stringify({
    godotCharacterShowcase: true,
    checkedCharacters: 10,
    uniqueNames: 10,
    uniqueOccupations: 10,
    skillsPerCharacter: 58,
    sensesPerCharacter: ["visual", "olfactory", "audibleFromTarget"],
    screenshotCount: 10,
    resultPath,
    manifestPath,
  }));
} finally {
  if (godot && godot.exitCode === null) godot.kill();
  await serverRuntime?.close("character_showcase_verification").catch(() => undefined);
  await setupRuntime?.stop().catch(() => undefined);
  await setupDatabase?.close().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
}
