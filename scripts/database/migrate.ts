import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { loadServerConfig } from "../../server/config/environment";
import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import { startLocalRuntimeContext } from "../development/localRuntime";

const environmentFile = resolve(process.cwd(), ".env");
if (existsSync(environmentFile)) process.loadEnvFile(environmentFile);

const localRuntime = process.env.DATABASE_URL ? null : await startLocalRuntimeContext();
const config = localRuntime ? null : loadServerConfig();
const databaseUrl = localRuntime?.environment.DATABASE_URL ?? config?.databaseUrl;
if (!databaseUrl) throw new Error("数据库迁移没有取得数据库地址");
const database = createDatabaseRuntime(databaseUrl);

try {
  await migrateDatabase(database.db, config?.migrationsPath);
  const migrationCount = await database.pool.query<{ count: number }>(
    "select count(*)::int as count from drizzle.__drizzle_migrations",
  );
  console.log(`数据库迁移完成；当前迁移数 ${migrationCount.rows[0]?.count ?? 0}`);
} finally {
  await database.close();
  if (localRuntime) await localRuntime.postgres.stop();
}
