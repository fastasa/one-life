import { ApiErrorEnvelopeSchema, type ApiErrorEnvelope } from "../../../shared/contracts/http";
import type { z } from "zod";

export class ApiClientError extends Error {
  public constructor(public readonly response: ApiErrorEnvelope) {
    super(response.error.message);
    this.name = "ApiClientError";
  }
}

export const requestJson = async <TSchema extends z.ZodType>(
  path: string,
  schema: TSchema,
  init?: RequestInit,
): Promise<z.infer<TSchema>> => {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...init?.headers,
    },
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    throw new ApiClientError(ApiErrorEnvelopeSchema.parse(body));
  }
  return schema.parse(body);
};
