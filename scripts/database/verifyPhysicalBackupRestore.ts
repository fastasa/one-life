import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import { LocalEmbeddedPostgres } from "./embeddedPostgres";
import { loadOrCreateLocalSecret } from "./localSecret";

const workspaceRoot = resolve(process.cwd());
const sourceDirectory = resolve(workspaceRoot, "var/postgres/batch9-backup-source");
const backupDirectory = resolve(workspaceRoot, "var/backups/batch9-postgres-physical");
const restoredDirectory = resolve(workspaceRoot, "var/postgres/batch9-backup-restored");
const expectedMigrationCount = readdirSync(resolve(workspaceRoot, "server/infrastructure/db/migrations"))
  .filter((name) => name.endsWith(".sql")).length;

const assertVerificationDirectory = (path: string, requiredPrefix: string) => {
  const workspaceRelative = relative(workspaceRoot, path).replaceAll("\\", "/");
  if (workspaceRelative.startsWith("../") || !workspaceRelative.startsWith(requiredPrefix)) {
    throw new Error(`拒绝操作工作区验证目录之外的路径：${path}`);
  }
};

assertVerificationDirectory(sourceDirectory, "var/postgres/batch9-");
assertVerificationDirectory(restoredDirectory, "var/postgres/batch9-");
assertVerificationDirectory(backupDirectory, "var/backups/batch9-");

const removeVerificationDirectory = (path: string) => rmSync(path, { recursive: true, force: true });
const markerId = "00000000-0000-4000-8000-00000000b009";
const user = "one_life";
const password = loadOrCreateLocalSecret(
  process.env.ONE_LIFE_BACKUP_POSTGRES_PASSWORD_PATH ?? "var/secrets/backup-restore-postgres-password",
);
const databaseName = "one_life_backup_check";
const sourcePort = Number(process.env.ONE_LIFE_BACKUP_SOURCE_PORT ?? 55_438);
const restoredPort = Number(process.env.ONE_LIFE_BACKUP_RESTORE_PORT ?? 55_439);
if (![sourcePort, restoredPort].every((port) => Number.isInteger(port) && port > 0 && port <= 65_535) || sourcePort === restoredPort) {
  throw new Error("备份恢复校验端口必须是两个不同的合法端口");
}
const createPostgres = (databaseDirectory: string, port: number) => new LocalEmbeddedPostgres({
  databaseDirectory,
  port,
  user,
  password,
  database: databaseName,
  persistent: true,
  verbose: process.env.ONE_LIFE_BACKUP_VERBOSE === "true",
});

const phase = process.argv[2];

if (phase === "backup") {
  for (const path of [sourceDirectory, backupDirectory, restoredDirectory]) removeVerificationDirectory(path);
  const source = createPostgres(sourceDirectory, sourcePort);
  try {
    await source.start();
    const runtime = createDatabaseRuntime(source.connectionString);
    try {
      await migrateDatabase(runtime.db);
      await runtime.pool.query(
        "insert into identity_users (id, display_name, identity_kind) values ($1, $2, 'developer')",
        [markerId, "第九批备份恢复校验"],
      );
      await runtime.pool.query("checkpoint");
    } finally {
      await runtime.close();
    }
  } finally {
    await source.stop();
    rmSync(resolve(sourceDirectory, "postmaster.pid"), { force: true });
  }
  mkdirSync(dirname(backupDirectory), { recursive: true });
  cpSync(sourceDirectory, backupDirectory, { recursive: true, errorOnExist: true });
  removeVerificationDirectory(sourceDirectory);
  console.log(JSON.stringify({ phase: "backup", backupDirectory: relative(workspaceRoot, backupDirectory).replaceAll("\\", "/") }));
  process.exit(0);
}

if (phase === "restore") {
  if (!existsSync(backupDirectory)) throw new Error("缺少上一阶段生成的物理备份目录");
  removeVerificationDirectory(restoredDirectory);
  cpSync(backupDirectory, restoredDirectory, { recursive: true, errorOnExist: true });
  const restored = createPostgres(restoredDirectory, restoredPort);
  let verificationReport: Record<string, unknown> | null = null;
  try {
    await restored.start();
    const runtime = createDatabaseRuntime(restored.connectionString);
    try {
      const marker = await runtime.pool.query<{ display_name: string }>(
        "select display_name from identity_users where id = $1",
        [markerId],
      );
      const migrations = await runtime.pool.query<{ count: string }>(
        "select count(*)::text as count from drizzle.__drizzle_migrations",
      );
      const tables = await runtime.pool.query<{ count: string }>(
        "select count(*)::text as count from information_schema.tables where table_schema = 'public'",
      );
      if (marker.rows[0]?.display_name !== "第九批备份恢复校验") {
        throw new Error("恢复后的数据库缺少备份前写入的校验记录");
      }
      if (Number(migrations.rows[0]?.count ?? 0) !== expectedMigrationCount) {
        throw new Error(`恢复后的迁移数量不正确：${migrations.rows[0]?.count ?? "missing"}`);
      }
      verificationReport = {
        backupKind: "cold_physical_copy",
        markerRestored: true,
        migrationCount: Number(migrations.rows[0]?.count),
        publicTableCount: Number(tables.rows[0]?.count),
        backupDirectory: relative(workspaceRoot, backupDirectory).replaceAll("\\", "/"),
      };
    } finally {
      await runtime.close();
    }
  } finally {
    await restored.stop();
    removeVerificationDirectory(restoredDirectory);
  }
  console.log(JSON.stringify(verificationReport));
  process.exit(0);
}

throw new Error("请使用 backup 或 restore 阶段运行备份恢复校验");
