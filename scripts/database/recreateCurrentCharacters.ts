import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

import { z } from "zod";

import { createDatabaseRuntime, type DatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import { LocalEmbeddedPostgres } from "./embeddedPostgres";
import { loadOrCreateLocalSecret } from "./localSecret";
import { verifyColdPostgresBackup } from "./coldPostgresBackup";
import {
  inspectCharacterRecreation,
  recreateCharactersInLife,
  type CharacterRecreationSpec,
} from "./characterRecreation";

const workspaceRoot = resolve(process.cwd());
const runtimeStatePath = resolve(workspaceRoot, "var/player-runtime-control/runtime.json");
const backupRoot = resolve(workspaceRoot, "var/backups/current-character-recreation");
const verificationRoot = resolve(workspaceRoot, "var/verification/character-generation");
const sourceDirectory = resolve(workspaceRoot, "var/postgres/development");
const mode = process.argv[2] ?? "dry-run";
const argumentValue = (prefix: string) => process.argv.slice(3).find((value) => value.startsWith(prefix))?.slice(prefix.length);
const requiredArgument = (prefix: string) => {
  const value = argumentValue(prefix);
  if (!value) throw new Error(`缺少 ${prefix}<value>`);
  return value;
};
const lifeId = z.uuid().parse(requiredArgument("--life-id="));

const assertWorkspacePath = (path: string, requiredPrefix: string) => {
  const workspaceRelative = relative(workspaceRoot, path).replaceAll("\\", "/");
  if (workspaceRelative.startsWith("../") || !workspaceRelative.startsWith(requiredPrefix)) {
    throw new Error(`拒绝访问工作区指定目录之外的路径：${path}`);
  }
};
assertWorkspacePath(backupRoot, "var/backups/current-character-recreation");
assertWorkspacePath(verificationRoot, "var/verification/character-generation");

const specs: CharacterRecreationSpec[] = [
  {
    expectedCharacterId: z.uuid().parse(requiredArgument("--old-player-id=")),
    controlMode: "player_direct",
    name: requiredArgument("--player-name="),
    sexAtBirth: z.enum(["female", "male"]).parse(requiredArgument("--player-sex=")),
    startingAgeYears: z.coerce.number().int().min(16).max(90).parse(requiredArgument("--player-age=")),
    generationSeed: requiredArgument("--player-seed="),
  },
  {
    expectedCharacterId: z.uuid().parse(requiredArgument("--old-autonomous-id=")),
    controlMode: "autonomous",
    name: requiredArgument("--autonomous-name="),
    sexAtBirth: z.enum(["female", "male"]).parse(requiredArgument("--autonomous-sex=")),
    startingAgeYears: z.coerce.number().int().min(16).max(90).parse(requiredArgument("--autonomous-age=")),
    generationSeed: requiredArgument("--autonomous-seed="),
  },
];

const openDatabase = async (): Promise<{
  database: DatabaseRuntime;
  ownedPostgres: LocalEmbeddedPostgres | null;
}> => {
  if (mode === "apply" && existsSync(runtimeStatePath)) {
    throw new Error("玩家运行时仍在运行；角色重建必须先完整停服，避免内存态回写旧角色");
  }
  if (process.env.DATABASE_URL) {
    const database = createDatabaseRuntime(process.env.DATABASE_URL);
    await database.checkConnection();
    return { database, ownedPostgres: null };
  }
  if (existsSync(runtimeStatePath)) {
    const state = JSON.parse(readFileSync(runtimeStatePath, "utf8")) as { databasePort?: number };
    const port = z.number().int().min(1).max(65_535).parse(state.databasePort);
    const password = loadOrCreateLocalSecret(
      process.env.ONE_LIFE_EMBEDDED_POSTGRES_PASSWORD_PATH ?? "var/secrets/development-postgres-password",
    );
    const database = createDatabaseRuntime(`postgresql://one_life:${encodeURIComponent(password)}@127.0.0.1:${port}/one_life_dev`);
    await database.checkConnection();
    return { database, ownedPostgres: null };
  }
  const password = loadOrCreateLocalSecret(
    process.env.ONE_LIFE_EMBEDDED_POSTGRES_PASSWORD_PATH ?? "var/secrets/development-postgres-password",
  );
  const ownedPostgres = new LocalEmbeddedPostgres({
    databaseDirectory: sourceDirectory,
    port: Number(process.env.ONE_LIFE_EMBEDDED_POSTGRES_PORT ?? 55_432),
    user: "one_life",
    password,
    database: "one_life_dev",
    persistent: true,
  });
  await ownedPostgres.start();
  const database = createDatabaseRuntime(ownedPostgres.connectionString);
  await migrateDatabase(database.db);
  return { database, ownedPostgres };
};

const opened = await openDatabase();
try {
  const inspection = await inspectCharacterRecreation(opened.database.db, lifeId, specs);
  if (mode === "dry-run") {
    mkdirSync(verificationRoot, { recursive: true });
    const reportPath = resolve(verificationRoot, `current-character-recreation-dry-run-${lifeId}.json`);
    assertWorkspacePath(reportPath, "var/verification/character-generation");
    writeFileSync(reportPath, `${JSON.stringify({ mode, specs, inspection }, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ status: "ready", reportPath, inspection }));
  } else if (mode === "apply") {
    if (argumentValue("--confirm-delete=") !== "2") {
      throw new Error("apply 模式必须明确提供 --confirm-delete=2");
    }
    const manifestPath = resolve(requiredArgument("--backup-manifest="));
    const backupManifest = verifyColdPostgresBackup({
      workspaceRoot,
      backupRoot,
      manifestPath,
      expectedSourceDirectory: sourceDirectory,
    });
    const backupAgeMilliseconds = Date.now() - new Date(backupManifest.createdAt).getTime();
    if (backupAgeMilliseconds < -60_000) {
      throw new Error("冷备份创建时间在未来，拒绝使用");
    }
    if (backupAgeMilliseconds > 30 * 60_000) {
      throw new Error("冷备份已超过 30 分钟；请在当前停库状态重新制作并校验备份");
    }
    const receipt = await recreateCharactersInLife(opened.database.db, lifeId, specs);
    const receiptPath = resolve(backupRoot, `${lifeId}-${Date.now()}-receipt.json`);
    assertWorkspacePath(receiptPath, "var/backups/current-character-recreation");
    mkdirSync(dirname(receiptPath), { recursive: true });
    writeFileSync(receiptPath, `${JSON.stringify({
      receiptVersion: 1,
      backupManifestPath: manifestPath,
      backupRootSha256: backupManifest.rootSha256,
      ...receipt,
    }, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ status: "applied", receiptPath, receipt }));
  } else {
    throw new Error("只支持 dry-run 或 apply 模式");
  }
} finally {
  await opened.database.close();
  await opened.ownedPostgres?.stop();
}
