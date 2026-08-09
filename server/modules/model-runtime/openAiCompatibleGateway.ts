import { z } from "zod";

import type { ModelCompletionOptions, ModelCompletionRequest, ModelGateway } from "./contracts";
import { ModelGatewayError } from "./contracts";
import { stableStringify } from "./stableEnvelope";
import { normalizeProviderUsage } from "./usage";

const CompletionResponseSchema = z.object({
  choices: z.array(z.object({
    message: z.object({ content: z.string().nullable() }),
  })).min(1),
  usage: z.unknown().optional(),
});

const CompletionStreamChunkSchema = z.object({
  choices: z.array(z.object({
    delta: z.object({ content: z.string().nullable().optional() }),
  })).default([]),
  usage: z.unknown().optional(),
});

const endpointFor = (baseUrl: string) => {
  const normalized = baseUrl.replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(normalized)) return normalized;
  if (/\/v1$/i.test(normalized)) return `${normalized}/chat/completions`;
  return `${normalized}/v1/chat/completions`;
};

export class OpenAiCompatibleGateway implements ModelGateway {
  public constructor(private readonly configuration: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMilliseconds: number;
  }) {}

  public describe() {
    return { available: true, provider: "openai-compatible", model: this.configuration.model } as const;
  }

  public async complete(request: ModelCompletionRequest, options?: ModelCompletionOptions) {
    const timeoutController = new AbortController();
    const signal = options?.signal
      ? AbortSignal.any([timeoutController.signal, options.signal])
      : timeoutController.signal;
    const timeout = setTimeout(() => timeoutController.abort(), this.configuration.timeoutMilliseconds);
    try {
      const response = await fetch(endpointFor(this.configuration.baseUrl), {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.configuration.apiKey}`,
        },
        body: JSON.stringify({
          model: this.configuration.model,
          stream: Boolean(options?.onTextDelta),
          temperature: request.temperature,
          max_tokens: request.maxTokens,
          messages: [
            {
              role: "system",
              content: [
                request.system,
                `稳定角色资料：${stableStringify(request.stableCharacterContext)}`,
                `输出协议：${stableStringify(request.outputContract)}`,
              ].join("\n"),
            },
            ...request.history,
            { role: "user", content: `本轮已验证事实：${stableStringify(request.tailContext)}` },
          ],
        }),
      });
      if (!response.ok) {
        throw new ModelGatewayError(`MODEL_HTTP_${response.status}`, `模型供应商返回 HTTP ${response.status}`);
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (!options?.onTextDelta || !contentType.includes("text/event-stream")) {
        const parsed = CompletionResponseSchema.safeParse(await response.json());
        if (!parsed.success) throw new ModelGatewayError("MODEL_PROTOCOL_INVALID", "模型供应商返回了不合规响应");
        const content = parsed.data.choices[0]?.message.content?.trim();
        if (!content) throw new ModelGatewayError("MODEL_EMPTY_RESPONSE", "模型供应商没有返回正文");
        options?.onTextDelta?.(content, content);
        return { content, usage: normalizeProviderUsage(parsed.data.usage) };
      }
      if (!response.body) throw new ModelGatewayError("MODEL_PROTOCOL_INVALID", "模型供应商没有返回可读取的流");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let accumulated = "";
      let usage: unknown;
      const consumeLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) return;
        const data = trimmed.slice(5).trim();
        if (!data || data === "[DONE]") return;
        let payload: unknown;
        try {
          payload = JSON.parse(data);
        } catch {
          return;
        }
        const parsed = CompletionStreamChunkSchema.safeParse(payload);
        if (!parsed.success) return;
        if (parsed.data.usage !== undefined) usage = parsed.data.usage;
        const delta = parsed.data.choices[0]?.delta.content ?? "";
        if (!delta) return;
        accumulated += delta;
        options.onTextDelta?.(delta, accumulated);
      };
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split(/\r?\n/u);
        buffer = lines.pop() ?? "";
        for (const line of lines) consumeLine(line);
        if (done) break;
      }
      if (buffer) consumeLine(buffer);
      const content = accumulated.trim();
      if (!content) throw new ModelGatewayError("MODEL_EMPTY_RESPONSE", "模型供应商没有返回正文");
      return { content, usage: normalizeProviderUsage(usage) };
    } catch (error) {
      if (error instanceof ModelGatewayError) throw error;
      if (options?.signal?.aborted) throw new ModelGatewayError("MODEL_CANCELLED", "模型调用已由用户停止");
      if (timeoutController.signal.aborted) throw new ModelGatewayError("MODEL_TIMEOUT", "模型调用超时");
      throw new ModelGatewayError("MODEL_REQUEST_FAILED", "模型调用失败");
    } finally {
      clearTimeout(timeout);
    }
  }
}

export class DisabledModelGateway implements ModelGateway {
  public describe() {
    return { available: false, provider: "disabled", model: "unconfigured" } as const;
  }

  public async complete(_request: ModelCompletionRequest): Promise<never> {
    throw new ModelGatewayError("MODEL_NOT_CONFIGURED", "尚未配置真实角色模型供应商");
  }
}
