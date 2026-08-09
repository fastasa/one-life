import { randomUUID } from "node:crypto";

import type { NextFunction, Request, Response } from "express";
import { z } from "zod";

const IncomingRequestIdSchema = z.uuid();

export const requestIdMiddleware = (
  request: Request,
  response: Response,
  next: NextFunction,
) => {
  const incoming = request.header("x-request-id");
  const parsed = incoming ? IncomingRequestIdSchema.safeParse(incoming) : null;
  const requestId = parsed?.success ? parsed.data : randomUUID();
  response.locals.requestId = requestId;
  response.setHeader("x-request-id", requestId);
  next();
};
