import { timingSafeEqual } from "node:crypto";

import type { IncomingMessage } from "node:http";
import type { RequestHandler } from "express";

import type { ServerConfig } from "../config/environment";
import { AppError } from "./errors";

const bearerToken = (authorization: string | undefined) => {
  const match = authorization?.match(/^Bearer\s+(.+)$/iu);
  return match?.[1] ?? null;
};

const tokensEqual = (received: string, expected: string) => {
  const receivedBuffer = Buffer.from(received, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);
};

export const isLoopbackAddress = (address: string | undefined) =>
  address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";

export const isAuthorizedPlayerRequest = (request: IncomingMessage, config: ServerConfig) => {
  if (!config.playerClient.enabled || !config.playerClient.token) return false;
  const received = bearerToken(request.headers.authorization);
  return received !== null && tokensEqual(received, config.playerClient.token);
};

export const requirePlayerClient = (config: ServerConfig): RequestHandler => (request, _response, next) => {
  if (!config.playerClient.enabled) {
    next(new AppError(404, "NOT_FOUND", "玩家客户端接口尚未启用"));
    return;
  }
  if (!isAuthorizedPlayerRequest(request, config)) {
    next(new AppError(401, "UNAUTHORIZED", "玩家客户端访问令牌无效"));
    return;
  }
  next();
};
