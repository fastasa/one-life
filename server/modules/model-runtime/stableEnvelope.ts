import { createHash } from "node:crypto";

import type { ModelCompletionRequest } from "./contracts";

const normalized = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(normalized);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, normalized(item)]),
    );
  }
  if (typeof value === "number" && Number.isFinite(value)) return Number(value.toFixed(6));
  return value;
};

export const stableStringify = (value: unknown) => JSON.stringify(normalized(value));
export const sha256 = (value: unknown) =>
  createHash("sha256").update(typeof value === "string" ? value : stableStringify(value)).digest("hex");

export const buildStableModelEnvelope = (request: ModelCompletionRequest) => {
  const systemHash = sha256(request.system);
  const messagePrefixHash = sha256({
    pipeline: request.pipeline,
    system: request.system,
    stableCharacterContext: request.stableCharacterContext,
    outputContract: request.outputContract,
    parameters: { temperature: request.temperature, maxTokens: request.maxTokens },
  });
  const requestBody = {
    system: request.system,
    stableCharacterContext: request.stableCharacterContext,
    history: request.history,
    tailContext: request.tailContext,
    outputContract: request.outputContract,
    temperature: request.temperature,
    maxTokens: request.maxTokens,
  };
  return {
    systemHash,
    messagePrefixHash,
    requestEnvelopeHash: sha256(requestBody),
    serializedTailContext: stableStringify(request.tailContext),
    requestBody,
  };
};
