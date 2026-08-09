import { describe, expect, it } from "vitest";

import { loadServerConfig } from "../../../../server/config/environment";

const validEnvironment = {
  APP_ENV: "development",
  DATABASE_URL: "postgresql://one_life:test-only-placeholder@127.0.0.1:55432/one_life_dev",
  ENABLE_DEVELOPER_IDENTITY: "true",
};

describe("server environment", () => {
  it("parses an explicitly enabled development identity", () => {
    const config = loadServerConfig(validEnvironment);

    expect(config.developerIdentity.enabled).toBe(true);
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(4310);
    expect(config.modelRuntime.provider).toBe("disabled");
  });

  it("rejects a missing PostgreSQL connection string", () => {
    expect(() => loadServerConfig({ APP_ENV: "test" })).toThrow();
  });

  it("forbids the local developer identity in production", () => {
    expect(() =>
      loadServerConfig({
        ...validEnvironment,
        APP_ENV: "production",
      }),
    ).toThrow("生产环境禁止启用本地开发者身份");
  });

  it("forbids the local player bootstrap in production", () => {
    expect(() => loadServerConfig({
      APP_ENV: "production",
      DATABASE_URL: validEnvironment.DATABASE_URL,
      ENABLE_PLAYER_CLIENT: "true",
      ENABLE_LOCAL_PLAYER_BOOTSTRAP: "true",
      PLAYER_CLIENT_TOKEN: "player-token-that-is-longer-than-32-characters",
      PLAYER_USER_ID: "00000000-0000-4000-8000-000000000002",
    })).toThrow("生产环境禁止启用本地玩家免登录入口");
  });

  it("allows a production player client without enabling developer identity", () => {
    const config = loadServerConfig({
      APP_ENV: "production",
      DATABASE_URL: validEnvironment.DATABASE_URL,
      ENABLE_DEVELOPER_IDENTITY: "false",
      ENABLE_PLAYER_CLIENT: "true",
      PLAYER_CLIENT_TOKEN: "player-token-that-is-longer-than-32-characters",
      PLAYER_USER_ID: "00000000-0000-4000-8000-000000000002",
      PLAYER_DISPLAY_NAME: "正式玩家",
    });

    expect(config.developerIdentity.enabled).toBe(false);
    expect(config.playerClient).toMatchObject({
      enabled: true,
      localBootstrapEnabled: false,
      userId: "00000000-0000-4000-8000-000000000002",
      displayName: "正式玩家",
    });
  });

  it("requires a complete model provider configuration", () => {
    expect(() => loadServerConfig({
      ...validEnvironment,
      MODEL_PROVIDER: "openai-compatible",
      MODEL_BASE_URL: "https://example.com/v1",
    })).toThrow("MODEL_API_KEY");
  });
});
