import { describe, expect, it } from "vitest";

import { loadServerConfig } from "../../../../server/config/environment";
import { isAuthorizedPlayerRequest, isLoopbackAddress } from "../../../../server/http/playerAuth";

const token = "player-auth-test-token-with-at-least-32-characters";
const config = loadServerConfig({
  APP_ENV: "production",
  DATABASE_URL: "postgresql://one_life:test-only-placeholder@127.0.0.1:55432/one_life_dev",
  ENABLE_DEVELOPER_IDENTITY: "false",
  ENABLE_PLAYER_CLIENT: "true",
  PLAYER_CLIENT_TOKEN: token,
  PLAYER_USER_ID: "00000000-0000-4000-8000-000000000002",
});

const requestWithAuthorization = (authorization?: string) => ({
  headers: authorization ? { authorization } : {},
}) as Parameters<typeof isAuthorizedPlayerRequest>[0];

describe("player client bearer authentication", () => {
  it("accepts only the exact bearer token", () => {
    expect(isAuthorizedPlayerRequest(requestWithAuthorization(`Bearer ${token}`), config)).toBe(true);
    expect(isAuthorizedPlayerRequest(requestWithAuthorization("Bearer wrong-token"), config)).toBe(false);
    expect(isAuthorizedPlayerRequest(requestWithAuthorization(), config)).toBe(false);
  });

  it("recognizes only explicit loopback addresses for local bootstrap", () => {
    expect(isLoopbackAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("::1")).toBe(true);
    expect(isLoopbackAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("192.168.1.8")).toBe(false);
    expect(isLoopbackAddress(undefined)).toBe(false);
  });
});
