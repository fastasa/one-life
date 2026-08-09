import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  ModelCatalogEntrySchema,
  ModelReasoningEffortSchema,
  type ModelCatalogEntry,
  type ModelReasoningEffort,
} from "../../../shared/contracts/modelRuntime";
import type { ModelCompletionOptions, ModelCompletionRequest, ModelGateway } from "./contracts";
import { ModelGatewayError } from "./contracts";
import { stableStringify } from "./stableEnvelope";

type JsonObject = Record<string, unknown>;
type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
type ActiveTurn = {
  turnId: string;
  finalMessage: string;
  onTextDelta?: ModelCompletionOptions["onTextDelta"];
  usage?: { inputTokens?: number; cachedInputTokens?: number; outputTokens?: number };
  resolve: (value: CodexTurnResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
type CodexTurnResult = {
  threadId: string;
  turnId: string;
  finalMessage: string;
  usage?: ActiveTurn["usage"];
};

const BRIDGE_INSTRUCTIONS = [
  "# One Life Codex subscription bridge",
  "This runtime is only a text-generation bridge for the One Life application.",
  "Do not inspect files, run commands, browse, call MCP, use apps, or request approval.",
  "The role identity and output contract come only from the current thread instructions.",
].join("\n");

const BASE_INSTRUCTIONS = [
  "你是“一生”应用内部的受控文本生成器。",
  "只能依据本轮提供的角色资料、可见历史和已验证事实生成规定 JSON。",
  "不得读取文件、调用工具、联网、执行命令或声称改变了世界状态。",
].join("\n");

const resolveCodexHome = () => resolve(String(process.env.ONE_LIFE_CODEX_HOME ?? "").trim() || join(homedir(), ".codex"));

export const prepareCodexBridgeRuntimeHome = (sourceHome = resolveCodexHome()) => {
  const resolvedSource = resolve(sourceHome);
  const runtimeHome = join(resolvedSource, "runtime", "one-life-subscription-bridge");
  mkdirSync(runtimeHome, { recursive: true });
  const sourceAuth = join(resolvedSource, "auth.json");
  const runtimeAuth = join(runtimeHome, "auth.json");
  if (existsSync(sourceAuth)) {
    let currentLink = false;
    if (existsSync(runtimeAuth)) {
      const sourceStat = statSync(sourceAuth);
      const runtimeStat = statSync(runtimeAuth);
      currentLink = sourceStat.dev === runtimeStat.dev && sourceStat.ino === runtimeStat.ino;
      if (!currentLink) unlinkSync(runtimeAuth);
    }
    if (!currentLink) linkSync(sourceAuth, runtimeAuth);
  }
  const override = join(runtimeHome, "AGENTS.override.md");
  if (!existsSync(override) || readFileSync(override, "utf8") !== BRIDGE_INSTRUCTIONS) {
    writeFileSync(override, BRIDGE_INSTRUCTIONS, "utf8");
  }
  return runtimeHome;
};

export const buildCodexAppServerArgs = () => [
  "app-server",
  "--stdio",
  "-c", "web_search=\"disabled\"",
  "-c", "features.plugins=false",
  "-c", "features.apps=false",
  "-c", "features.browser_use=false",
  "-c", "features.computer_use=false",
  "-c", "features.in_app_browser=false",
];

const resolveCodexExecutable = () => {
  const configured = String(process.env.ONE_LIFE_CODEX_CLI_PATH ?? "").trim();
  if (configured) return configured;
  if (process.platform !== "win32") return "codex";
  const packageName = process.arch === "arm64" ? "codex-win32-arm64" : "codex-win32-x64";
  const target = process.arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc";
  const candidate = join(
    process.env.APPDATA || join(homedir(), "AppData", "Roaming"),
    "npm", "node_modules", "@openai", "codex", "node_modules", "@openai", packageName,
    "vendor", target, "bin", "codex.exe",
  );
  return existsSync(candidate) ? candidate : "codex.exe";
};

export const outputSchemaFor = (request: ModelCompletionRequest): JsonObject => {
  if (request.pipeline === "character_reply") {
    const rawIntentKeys = (request.outputContract as { intentKeys?: unknown }).intentKeys;
    const intentKeys = Array.isArray(rawIntentKeys)
      ? rawIntentKeys.filter((value): value is string => typeof value === "string")
      : [];
    const rawRequired = (request.outputContract as { required?: unknown }).required;
    const requiresPersonalityProfile = Array.isArray(rawRequired) && rawRequired.includes("personalityProfile");
    const properties: JsonObject = {
      reply: { type: "string", minLength: 1, maxLength: 2_000 },
      intentKey: intentKeys.length
        ? { anyOf: [{ type: "string", enum: intentKeys }, { type: "null" }] }
        : { type: "null" },
    };
    const required = ["reply", "intentKey"];
    if (requiresPersonalityProfile) {
      properties.personalityProfile = { type: "string", minLength: 40, maxLength: 3_000 };
      required.push("personalityProfile");
    }
    return {
      type: "object",
      additionalProperties: false,
      properties,
      required,
    };
  }
  const rawActionKeys = (request.outputContract as { allowedActionKeys?: unknown }).allowedActionKeys;
  const actionKeys = Array.isArray(rawActionKeys)
    ? rawActionKeys.filter((value): value is string => typeof value === "string")
    : [];
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      actionKey: { type: "string", enum: actionKeys },
      arguments: { type: "object", additionalProperties: true },
    },
    required: ["actionKey", "arguments"],
  };
};

export const renderCodexTurnInput = (request: ModelCompletionRequest) => {
  const history = request.history.map((message) =>
    `${message.role === "assistant" ? "【角色】" : "【用户或世界】"}\n${message.content}`).join("\n\n");
  return [
    history,
    `【本轮已验证事实】\n${stableStringify(request.tailContext)}`,
  ].filter(Boolean).join("\n\n");
};

export class CodexAppServerClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private startPromise: Promise<void> | null = null;
  private stdoutBuffer = "";
  private stderrTail = "";
  private nextRequestId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly activeTurns = new Map<string, ActiveTurn>();
  private readonly bridgeCwd = join(tmpdir(), "one-life-codex-subscription-bridge");

  public constructor() {
    mkdirSync(this.bridgeCwd, { recursive: true });
  }

  private async ensureStarted() {
    if (this.child && !this.child.killed) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = new Promise<void>((resolveReady, rejectReady) => {
      const environment = { ...process.env, CODEX_HOME: prepareCodexBridgeRuntimeHome() };
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(resolveCodexExecutable(), buildCodexAppServerArgs(), {
          cwd: this.bridgeCwd,
          env: environment,
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (error) {
        rejectReady(new Error(`无法启动 Codex App Server：${error instanceof Error ? error.message : "未知错误"}`));
        return;
      }
      this.child = child;
      this.stderrTail = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => this.consumeStdout(chunk));
      child.stderr.on("data", (chunk: string) => {
        this.stderrTail = `${this.stderrTail}${chunk}`.slice(-4_000);
      });
      child.once("error", (error) => {
        const wrapped = new Error(`Codex App Server 启动失败：${error.message}`);
        rejectReady(wrapped);
        this.terminate(wrapped);
      });
      child.once("exit", (code) => {
        if (this.child !== child) return;
        const detail = this.stderrTail.trim().slice(-800);
        this.terminate(new Error(`Codex App Server 已退出（code=${code ?? "null"}）${detail ? `：${detail}` : ""}`));
      });
      this.request("initialize", {
        clientInfo: { name: "one-life", title: "一生 Codex 订阅桥", version: "0.1.0" },
        capabilities: { experimentalApi: true, requestAttestation: false },
      }, 30_000).then(async () => {
        this.notify("initialized", {});
        const result = await this.request("account/read", {}) as { account?: { type?: unknown } | null };
        if (result.account?.type !== "chatgpt") {
          throw new Error("Codex 订阅桥需要本机 ChatGPT 登录态；请先在终端执行 codex login");
        }
        resolveReady();
      }).catch((error: unknown) => {
        this.terminate(error instanceof Error ? error : new Error("Codex 订阅桥初始化失败"));
        rejectReady(error);
      });
    }).finally(() => {
      if (!this.child || this.child.killed) this.startPromise = null;
    });
    return this.startPromise;
  }

  private consumeStdout(chunk: string) {
    this.stdoutBuffer += chunk;
    let newline = this.stdoutBuffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (line) {
        try {
          this.handleMessage(JSON.parse(line) as JsonObject);
        } catch {
          // stdout 的非协议诊断行不会作为成功响应；正式失败仍经 JSON-RPC 或 stderr 暴露。
        }
      }
      newline = this.stdoutBuffer.indexOf("\n");
    }
  }

  private handleMessage(message: JsonObject) {
    if (typeof message.id === "number" && this.pending.has(message.id)) {
      const pending = this.pending.get(message.id)!;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        pending.reject(new Error(String((message.error as { message?: unknown }).message ?? "Codex App Server 请求失败")));
      } else {
        pending.resolve(message.result);
      }
      return;
    }
    if ((typeof message.id === "number" || typeof message.id === "string") && typeof message.method === "string") {
      this.write({ id: message.id, error: { code: -32601, message: "一生订阅桥不开放 Codex 原生客户端工具" } });
      return;
    }
    const params = message.params && typeof message.params === "object" ? message.params as JsonObject : {};
    const threadId = String(params.threadId ?? "");
    const active = threadId ? this.activeTurns.get(threadId) : null;
    if (!active) return;
    const method = String(message.method ?? "");
    if (method === "item/agentMessage/delta") {
      const delta = String(params.delta ?? "");
      active.finalMessage += delta;
      if (delta) active.onTextDelta?.(delta, active.finalMessage);
      return;
    }
    if (method === "item/completed") {
      const item = params.item as { type?: unknown; text?: unknown } | undefined;
      if (item?.type === "agentMessage" && typeof item.text === "string" && item.text !== active.finalMessage) {
        const previous = active.finalMessage;
        active.finalMessage = item.text;
        active.onTextDelta?.(item.text.startsWith(previous) ? item.text.slice(previous.length) : item.text, item.text);
      }
      return;
    }
    if (method === "thread/tokenUsage/updated") {
      const usage = (params.tokenUsage as { last?: ActiveTurn["usage"] } | undefined)?.last;
      if (usage) active.usage = usage;
      return;
    }
    if (method !== "turn/completed") return;
    const turn = params.turn as { id?: unknown; status?: unknown; error?: { message?: unknown } | null } | undefined;
    if (active.turnId && turn?.id && active.turnId !== String(turn.id)) return;
    this.activeTurns.delete(threadId);
    clearTimeout(active.timer);
    if (turn?.status === "failed") {
      active.reject(new Error(String(turn.error?.message ?? "Codex turn 执行失败")));
    } else if (!active.finalMessage.trim()) {
      active.reject(new Error("Codex turn 已结束但没有返回最终消息"));
    } else {
      active.resolve({
        threadId,
        turnId: String(turn?.id ?? active.turnId),
        finalMessage: active.finalMessage,
        ...(active.usage ? { usage: active.usage } : {}),
      });
    }
  }

  private write(message: JsonObject) {
    if (!this.child || this.child.killed) throw new Error("Codex App Server 尚未启动");
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private notify(method: string, params: JsonObject) {
    this.write({ method, params });
  }

  private request(method: string, params: JsonObject, timeoutMilliseconds = 30_000): Promise<unknown> {
    const id = this.nextRequestId++;
    return new Promise((resolveRequest, rejectRequest) => {
      const timer = setTimeout(() => {
        const error = new Error(`Codex App Server 请求超时：${method}${this.stderrTail ? `；${this.stderrTail.slice(-800)}` : ""}`);
        this.terminate(error);
      }, timeoutMilliseconds);
      this.pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer });
      try {
        this.write({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectRequest(error instanceof Error ? error : new Error("Codex App Server 写入失败"));
      }
    });
  }

  private terminate(error: Error) {
    const child = this.child;
    this.child = null;
    this.startPromise = null;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    for (const active of this.activeTurns.values()) {
      clearTimeout(active.timer);
      active.reject(error);
    }
    this.activeTurns.clear();
    if (child && !child.killed) child.kill();
  }

  public async listModels(): Promise<ModelCatalogEntry[]> {
    await this.ensureStarted();
    const rows: Array<Record<string, unknown>> = [];
    let cursor: string | null = null;
    do {
      const result = await this.request("model/list", { includeHidden: false, ...(cursor ? { cursor } : {}) }) as {
        data?: Array<Record<string, unknown>>;
        nextCursor?: unknown;
      };
      rows.push(...(Array.isArray(result.data) ? result.data : []));
      cursor = typeof result.nextCursor === "string" && result.nextCursor ? result.nextCursor : null;
    } while (cursor);
    return rows.flatMap((row) => {
      if (row.hidden === true) return [];
      const id = String(row.model ?? row.id ?? "").trim();
      if (!id) return [];
      const efforts = Array.isArray(row.supportedReasoningEfforts)
        ? row.supportedReasoningEfforts.flatMap((raw) => {
            const item = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
            const parsed = ModelReasoningEffortSchema.safeParse(item.reasoningEffort);
            return parsed.success ? [{
              reasoningEffort: parsed.data,
              ...(String(item.description ?? "").trim() ? { description: String(item.description).trim() } : {}),
            }] : [];
          })
        : [];
      const defaultEffort = ModelReasoningEffortSchema.safeParse(row.defaultReasoningEffort);
      return [ModelCatalogEntrySchema.parse({
        id,
        supportedReasoningEfforts: efforts,
        defaultReasoningEffort: defaultEffort.success ? defaultEffort.data : null,
      })];
    });
  }

  public async runTurn(input: {
    model: string;
    effort: ModelReasoningEffort | null;
    developerInstructions: string;
    text: string;
    outputSchema: JsonObject;
    timeoutMilliseconds: number;
    signal?: AbortSignal;
    onTextDelta?: ModelCompletionOptions["onTextDelta"];
  }): Promise<CodexTurnResult> {
    await this.ensureStarted();
    const threadResult = await this.request("thread/start", {
      ...(input.model !== "default" ? { model: input.model } : {}),
      cwd: this.bridgeCwd,
      runtimeWorkspaceRoots: [],
      approvalPolicy: "never",
      permissions: ":read-only",
      baseInstructions: BASE_INSTRUCTIONS,
      developerInstructions: input.developerInstructions,
      ephemeral: true,
      environments: [],
      selectedCapabilityRoots: [],
      dynamicTools: [],
      serviceName: "one-life-codex-subscription-bridge",
    }, Math.min(input.timeoutMilliseconds, 75_000)) as { thread?: { id?: unknown } };
    const threadId = String(threadResult.thread?.id ?? "");
    if (!threadId) throw new Error("Codex App Server 未返回 thread id");
    let resolveTurn!: (result: CodexTurnResult) => void;
    let rejectTurn!: (error: Error) => void;
    const result = new Promise<CodexTurnResult>((resolveResult, rejectResult) => {
      resolveTurn = resolveResult;
      rejectTurn = rejectResult;
    });
    const timer = setTimeout(() => {
      this.activeTurns.delete(threadId);
      rejectTurn(new Error(`Codex turn 超时（${input.timeoutMilliseconds}ms）`));
    }, input.timeoutMilliseconds);
    const active: ActiveTurn = {
      turnId: "",
      finalMessage: "",
      resolve: resolveTurn,
      reject: rejectTurn,
      timer,
      ...(input.onTextDelta ? { onTextDelta: input.onTextDelta } : {}),
    };
    this.activeTurns.set(threadId, active);
    const abort = () => {
      this.activeTurns.delete(threadId);
      clearTimeout(timer);
      if (active.turnId) void this.request("turn/interrupt", { threadId, turnId: active.turnId }, 10_000).catch(() => undefined);
      const error = new Error("Codex 订阅桥调用已取消");
      error.name = "AbortError";
      rejectTurn(error);
    };
    if (input.signal?.aborted) abort();
    else input.signal?.addEventListener("abort", abort, { once: true });
    try {
      if (!input.signal?.aborted) {
        const turnResult = await this.request("turn/start", {
          threadId,
          input: [{ type: "text", text: input.text }],
          approvalPolicy: "never",
          environments: [],
          ...(input.model !== "default" ? { model: input.model } : {}),
          ...(input.effort ? { effort: input.effort } : {}),
          summary: "none",
          outputSchema: input.outputSchema,
        }) as { turn?: { id?: unknown } };
        active.turnId = String(turnResult.turn?.id ?? "");
      }
      return await result;
    } finally {
      input.signal?.removeEventListener("abort", abort);
      void this.request("thread/delete", { threadId }, 10_000).catch(() => undefined);
    }
  }

  public close() {
    this.terminate(new Error("Codex 订阅桥已关闭"));
  }
}

export class CodexSubscriptionGateway implements ModelGateway {
  public constructor(private readonly configuration: {
    client: CodexAppServerClient;
    model: string;
    effort: ModelReasoningEffort | null;
    timeoutMilliseconds: number;
  }) {}

  public describe() {
    return { available: true, provider: "codex-subscription", model: this.configuration.model } as const;
  }

  public async complete(request: ModelCompletionRequest, options?: ModelCompletionOptions) {
    try {
      const result = await this.configuration.client.runTurn({
        model: this.configuration.model,
        effort: this.configuration.effort,
        timeoutMilliseconds: this.configuration.timeoutMilliseconds,
        developerInstructions: [
          request.system,
          `稳定角色资料：${stableStringify(request.stableCharacterContext)}`,
          `输出协议：${stableStringify(request.outputContract)}`,
        ].join("\n"),
        text: renderCodexTurnInput(request),
        outputSchema: outputSchemaFor(request),
        ...(options?.signal ? { signal: options.signal } : {}),
        ...(options?.onTextDelta ? { onTextDelta: options.onTextDelta } : {}),
      });
      return {
        content: result.finalMessage.trim(),
        usage: {
          inputTokens: Math.max(0, Math.trunc(result.usage?.inputTokens ?? 0)),
          outputTokens: Math.max(0, Math.trunc(result.usage?.outputTokens ?? 0)),
          cacheReadTokens: Math.max(0, Math.trunc(result.usage?.cachedInputTokens ?? 0)),
          cacheCreationTokens: 0,
          evidence: result.usage ? "provider_reported" as const : "provider_usage_missing" as const,
        },
      };
    } catch (error) {
      if (options?.signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
        throw new ModelGatewayError("MODEL_CANCELLED", "模型调用已由用户停止");
      }
      throw new ModelGatewayError("CODEX_SUBSCRIPTION_FAILED", error instanceof Error ? error.message : "Codex 订阅桥调用失败");
    }
  }
}
