import { resolve } from "node:path";

import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import { LocalEmbeddedPostgres } from "../database/embeddedPostgres";
import { loadOrCreateLocalSecret } from "../database/localSecret";

const LOCAL_PLAYER_USER_ID = "00000000-0000-4000-8000-000000000001";

export const describeFailure = (error: unknown) => {
  if (error instanceof Error) return error.stack ?? error.message;
  if (error === undefined) return "上游进程没有返回错误正文";
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

export type LocalRuntimeContext = {
  databaseDirectory: string;
  databasePort: number;
  environment: NodeJS.ProcessEnv;
  playerClientTokenPath: string;
  postgres: LocalEmbeddedPostgres;
};

/**
 * 本机开发与一键玩家启动必须共用这一份数据目录、身份和会话配置。
 * 任何调用方自行拼第二套默认值，都会让同一台电脑看见不同的“存档真值”。
 */
export const startLocalRuntimeContext = async (): Promise<LocalRuntimeContext> => {
  const configuredPort = Number(process.env.ONE_LIFE_EMBEDDED_POSTGRES_PORT ?? 55_432);
  if (!Number.isInteger(configuredPort) || configuredPort < 1 || configuredPort > 65_535) {
    throw new Error("ONE_LIFE_EMBEDDED_POSTGRES_PORT 必须是合法端口");
  }
  const databaseDirectory = resolve(
    process.cwd(),
    process.env.ONE_LIFE_EMBEDDED_POSTGRES_DIRECTORY ?? "var/postgres/development",
  );
  const databasePassword = loadOrCreateLocalSecret(
    process.env.ONE_LIFE_EMBEDDED_POSTGRES_PASSWORD_PATH ?? "var/secrets/development-postgres-password",
  );
  const playerClientTokenPath = resolve(
    process.cwd(),
    process.env.ONE_LIFE_PLAYER_CLIENT_TOKEN_PATH ?? "var/secrets/player-client-token",
  );
  const playerClientToken = loadOrCreateLocalSecret(playerClientTokenPath);
  const postgres = new LocalEmbeddedPostgres({
    databaseDirectory,
    port: configuredPort,
    user: "one_life",
    password: databasePassword,
    database: "one_life_dev",
    persistent: true,
  });

  try {
    await postgres.start();
  } catch (error) {
    throw new Error(`嵌入式 PostgreSQL 启动失败：${describeFailure(error)}`, { cause: error });
  }

  const databaseUrl = postgres.connectionString;
  try {
    const database = createDatabaseRuntime(databaseUrl);
    try {
      await migrateDatabase(database.db);
    } finally {
      await database.close();
    }
  } catch (error) {
    await postgres.stop();
    throw error;
  }

  return {
    databaseDirectory,
    databasePort: configuredPort,
    playerClientTokenPath,
    postgres,
    environment: {
      ...process.env,
      APP_ENV: "development",
      DATABASE_URL: databaseUrl,
      ENABLE_DEVELOPER_IDENTITY: "true",
      DEVELOPER_USER_ID: LOCAL_PLAYER_USER_ID,
      DEVELOPER_DISPLAY_NAME: "本地开发者",
      ENABLE_PLAYER_CLIENT: "true",
      ENABLE_LOCAL_PLAYER_BOOTSTRAP: "true",
      PLAYER_CLIENT_TOKEN: playerClientToken,
      PLAYER_USER_ID: LOCAL_PLAYER_USER_ID,
      PLAYER_DISPLAY_NAME: "本地玩家",
    },
  };
};
