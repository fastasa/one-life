import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { migrate } from "drizzle-orm/node-postgres/migrator";

import type { AppDatabase } from "./client";

export const resolveMigrationsFolder = (override?: string) => {
  if (override) return resolve(override);

  const sourceFolder = resolve(process.cwd(), "server/infrastructure/db/migrations");
  if (existsSync(sourceFolder)) return sourceFolder;

  return resolve(process.cwd(), "dist/server/migrations");
};

export const migrateDatabase = async (db: AppDatabase, migrationsFolder?: string) => {
  const resolvedFolder = resolveMigrationsFolder(migrationsFolder);
  if (!existsSync(resolvedFolder)) {
    throw new Error(`找不到数据库迁移目录：${resolvedFolder}`);
  }
  await migrate(db, { migrationsFolder: resolvedFolder });
};
