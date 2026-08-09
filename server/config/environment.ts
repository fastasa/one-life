import { resolve } from "node:path";

import { z } from "zod";

const BooleanEnvironmentSchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

const ServerEnvironmentSchema = z
  .object({
    APP_ENV: z.enum(["development", "test", "production"]).default("development"),
    HOST: z.string().min(1).default("127.0.0.1"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4310),
    DATABASE_URL: z.string().url().startsWith("postgresql://"),
    ENABLE_DEVELOPER_IDENTITY: BooleanEnvironmentSchema.default(false),
    DEVELOPER_USER_ID: z.uuid().default("00000000-0000-4000-8000-000000000001"),
    DEVELOPER_DISPLAY_NAME: z.string().trim().min(1).max(100).default("本地开发者"),
    ENABLE_PLAYER_CLIENT: BooleanEnvironmentSchema.default(false),
    ENABLE_LOCAL_PLAYER_BOOTSTRAP: BooleanEnvironmentSchema.default(false),
    PLAYER_CLIENT_TOKEN: z.string().min(32).optional(),
    PLAYER_USER_ID: z.uuid().optional(),
    PLAYER_DISPLAY_NAME: z.string().trim().min(1).max(100).default("本地玩家"),
    WEB_DIST_PATH: z.string().min(1).default("dist/web"),
    MIGRATIONS_PATH: z.string().min(1).optional(),
    MODEL_PROVIDER: z.enum(["disabled", "openai-compatible"]).default("disabled"),
    MODEL_BASE_URL: z.string().url().optional(),
    MODEL_API_KEY: z.string().min(1).optional(),
    MODEL_NAME: z.string().min(1).optional(),
    MODEL_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(600_000).default(120_000),
    MODEL_CONFIG_MASTER_KEY: z.string().min(1).optional(),
    MODEL_CONFIG_KEY_PATH: z.string().min(1).default("var/secrets/model-runtime.key"),
  })
  .superRefine((environment, context) => {
    if (environment.APP_ENV === "production" && environment.ENABLE_DEVELOPER_IDENTITY) {
      context.addIssue({
        code: "custom",
        path: ["ENABLE_DEVELOPER_IDENTITY"],
        message: "生产环境禁止启用本地开发者身份",
      });
    }
    if (environment.APP_ENV === "production" && environment.ENABLE_LOCAL_PLAYER_BOOTSTRAP) {
      context.addIssue({
        code: "custom",
        path: ["ENABLE_LOCAL_PLAYER_BOOTSTRAP"],
        message: "生产环境禁止启用本地玩家免登录入口",
      });
    }
    if (environment.ENABLE_PLAYER_CLIENT && !environment.PLAYER_CLIENT_TOKEN) {
      context.addIssue({
        code: "custom",
        path: ["PLAYER_CLIENT_TOKEN"],
        message: "启用玩家客户端时必须提供独立访问令牌",
      });
    }
    if (environment.MODEL_PROVIDER !== "disabled") {
      for (const [key, value] of [
        ["MODEL_BASE_URL", environment.MODEL_BASE_URL],
        ["MODEL_API_KEY", environment.MODEL_API_KEY],
        ["MODEL_NAME", environment.MODEL_NAME],
      ] as const) {
        if (!value) context.addIssue({ code: "custom", path: [key], message: `${key} 是启用模型供应商时的必填项` });
      }
    }
  });

export type ServerConfig = {
  appEnvironment: "development" | "test" | "production";
  host: string;
  port: number;
  databaseUrl: string;
  developerIdentity: {
    enabled: boolean;
    userId: string;
    displayName: string;
  };
    playerClient: {
      enabled: boolean;
      localBootstrapEnabled: boolean;
      token?: string;
      userId: string;
      displayName: string;
  };
  webDistPath: string;
  migrationsPath?: string;
  modelRuntime: {
    provider: "disabled" | "openai-compatible";
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    timeoutMilliseconds: number;
  };
  modelRuntimeEncryption: {
    masterKey?: string;
    developmentKeyPath: string;
  };
};

export const loadServerConfig = (
  environment: NodeJS.ProcessEnv = process.env,
): ServerConfig => {
  const parsed = ServerEnvironmentSchema.parse(environment);
  return {
    appEnvironment: parsed.APP_ENV,
    host: parsed.HOST,
    port: parsed.PORT,
    databaseUrl: parsed.DATABASE_URL,
    developerIdentity: {
      enabled: parsed.ENABLE_DEVELOPER_IDENTITY,
      userId: parsed.DEVELOPER_USER_ID,
      displayName: parsed.DEVELOPER_DISPLAY_NAME,
    },
    playerClient: {
      enabled: parsed.ENABLE_PLAYER_CLIENT,
      localBootstrapEnabled: parsed.ENABLE_LOCAL_PLAYER_BOOTSTRAP,
      ...(parsed.PLAYER_CLIENT_TOKEN ? { token: parsed.PLAYER_CLIENT_TOKEN } : {}),
      userId: parsed.PLAYER_USER_ID ?? parsed.DEVELOPER_USER_ID,
      displayName: parsed.PLAYER_DISPLAY_NAME,
    },
    webDistPath: resolve(process.cwd(), parsed.WEB_DIST_PATH),
    ...(parsed.MIGRATIONS_PATH ? { migrationsPath: parsed.MIGRATIONS_PATH } : {}),
    modelRuntime: {
      provider: parsed.MODEL_PROVIDER,
      ...(parsed.MODEL_BASE_URL ? { baseUrl: parsed.MODEL_BASE_URL } : {}),
      ...(parsed.MODEL_API_KEY ? { apiKey: parsed.MODEL_API_KEY } : {}),
      ...(parsed.MODEL_NAME ? { model: parsed.MODEL_NAME } : {}),
      timeoutMilliseconds: parsed.MODEL_TIMEOUT_MS,
    },
    modelRuntimeEncryption: {
      ...(parsed.MODEL_CONFIG_MASTER_KEY ? { masterKey: parsed.MODEL_CONFIG_MASTER_KEY } : {}),
      developmentKeyPath: resolve(process.cwd(), parsed.MODEL_CONFIG_KEY_PATH),
    },
  };
};
