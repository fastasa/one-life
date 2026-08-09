import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";

import type { ApiErrorCode, ApiErrorEnvelope } from "../../shared/contracts/http";

export class AppError extends Error {
  public constructor(
    public readonly status: number,
    public readonly code: ApiErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const requestIdOf = (response: Response): string => {
  const requestId = response.locals.requestId;
  return typeof requestId === "string" ? requestId : "00000000-0000-4000-8000-000000000000";
};

export const notFoundHandler = (_request: Request, response: Response) => {
  const body: ApiErrorEnvelope = {
    error: {
      code: "NOT_FOUND",
      message: "没有找到请求的资源",
      requestId: requestIdOf(response),
    },
  };
  response.status(404).json(body);
};

export const errorHandler = (
  error: unknown,
  _request: Request,
  response: Response,
  _next: NextFunction,
) => {
  const requestId = requestIdOf(response);

  if (error instanceof ZodError) {
    const body: ApiErrorEnvelope = {
      error: {
        code: "INVALID_REQUEST",
        message: "请求内容不符合正式协议",
        requestId,
        details: error.issues,
      },
    };
    response.status(400).json(body);
    return;
  }

  if (error instanceof AppError) {
    const body: ApiErrorEnvelope = {
      error: {
        code: error.code,
        message: error.message,
        requestId,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
    response.status(error.status).json(body);
    return;
  }

  console.error(`[${requestId}] 未处理的服务端错误`, error);
  const body: ApiErrorEnvelope = {
    error: {
      code: "INTERNAL_ERROR",
      message: "服务端发生未处理错误",
      requestId,
    },
  };
  response.status(500).json(body);
};
