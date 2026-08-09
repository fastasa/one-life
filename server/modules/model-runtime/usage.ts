import type { ModelUsage } from "../../../shared/contracts/conversation";

const integer = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
};

export const normalizeProviderUsage = (usage: unknown): ModelUsage => {
  if (!usage || typeof usage !== "object") {
    return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, evidence: "provider_usage_missing" };
  }
  const source = usage as Record<string, unknown>;
  const details = source.prompt_tokens_details && typeof source.prompt_tokens_details === "object"
    ? source.prompt_tokens_details as Record<string, unknown>
    : {};
  const inputTokens = integer(source.prompt_tokens ?? source.promptTokens ?? source.input_tokens ?? source.inputTokens);
  const outputTokens = integer(source.completion_tokens ?? source.completionTokens ?? source.output_tokens ?? source.outputTokens);
  const cacheReadTokens = integer(
    source.cache_read_input_tokens
      ?? source.cacheReadInputTokens
      ?? source.prompt_cache_hit_tokens
      ?? details.cached_tokens,
  );
  const cacheCreationTokens = integer(
    source.cache_creation_input_tokens
      ?? source.cacheCreationInputTokens
      ?? source.cache_write_tokens
      ?? source.cacheWriteTokens
      ?? details.cache_write_tokens
      ?? details.cacheWriteTokens,
  );
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    evidence: inputTokens || outputTokens || cacheReadTokens || cacheCreationTokens
      ? "provider_reported"
      : "provider_usage_missing",
  };
};
