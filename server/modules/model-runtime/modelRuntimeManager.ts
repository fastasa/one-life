import { resolve } from "node:path";

import {
  ModelCatalogRequestSchema,
  ModelCatalogResponseSchema,
  ModelConnectionTestResponseSchema,
  SavePlayerModelConfigurationRequestSchema,
  ModelRuntimeSettingsSnapshotSchema,
  SaveModelProviderPresetRequestSchema,
  UpdateModelUsageSettingRequestSchema,
  type ModelCatalogRequest,
  type ModelRuntimeDescription,
  type SaveModelProviderPresetRequest,
  type SavePlayerModelConfigurationRequest,
  type UpdateModelUsageSettingRequest,
} from "../../../shared/contracts/modelRuntime";
import type { ModelPipeline } from "../../../shared/contracts/conversation";
import type { ServerConfig } from "../../config/environment";
import type { AppDatabase } from "../../infrastructure/db/client";
import { CodexAppServerClient, CodexSubscriptionGateway } from "./codexSubscriptionBridge";
import type { ModelCompletionOptions, ModelCompletionRequest, ModelGateway } from "./contracts";
import { ModelGatewayError } from "./contracts";
import { ModelRuntimeSettingsRepository, type InternalModelProviderPreset } from "./modelRuntimeSettingsRepository";
import { ModelSecretCipher } from "./modelSecretCipher";
import { DisabledModelGateway, OpenAiCompatibleGateway } from "./openAiCompatibleGateway";

type RuntimeSelection = {
  description: ModelRuntimeDescription;
  gateway: ModelGateway;
};

const pipelines: ModelPipeline[] = ["character_reply", "action_translator"];

const modelsEndpointFor = (baseUrl: string) => {
  const normalized = baseUrl.replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
  return /\/v1$/i.test(normalized) ? `${normalized}/models` : `${normalized}/v1/models`;
};

export class ModelRuntimeManager implements ModelGateway {
  private readonly repository: ModelRuntimeSettingsRepository;
  private readonly codexClient = new CodexAppServerClient();
  private selections = new Map<ModelPipeline, RuntimeSelection>();
  private presets: InternalModelProviderPreset[] = [];
  private usages: Awaited<ReturnType<ModelRuntimeSettingsRepository["listUsageSettings"]>> = [];

  public constructor(
    database: AppDatabase,
    config: ServerConfig,
    private readonly fallbackGateway: ModelGateway = new DisabledModelGateway(),
  ) {
    this.repository = new ModelRuntimeSettingsRepository(database, new ModelSecretCipher({
      appEnvironment: config.appEnvironment,
      ...(config.modelRuntimeEncryption.masterKey
        ? { configuredMasterKey: config.modelRuntimeEncryption.masterKey }
        : {}),
      developmentKeyPath: config.modelRuntimeEncryption.developmentKeyPath,
    }));
  }

  public async initialize() {
    await this.refresh();
  }

  private disabledSelection(): RuntimeSelection {
    return {
      description: { available: false, provider: "disabled", model: "unconfigured", presetId: null, presetName: null },
      gateway: new DisabledModelGateway(),
    };
  }

  private selectionFor(pipeline: ModelPipeline): RuntimeSelection {
    return this.selections.get(pipeline) ?? this.disabledSelection();
  }

  private gatewayFor(preset: InternalModelProviderPreset, model: string, reasoningEffort: UpdateModelUsageSettingRequest["reasoningEffort"]) {
    if (preset.providerType === "codex-subscription") {
      return new CodexSubscriptionGateway({
        client: this.codexClient,
        model,
        effort: reasoningEffort,
        timeoutMilliseconds: preset.timeoutMilliseconds,
      });
    }
    const apiKey = this.repository.decryptApiKey(preset);
    if (!apiKey || !preset.baseUrl) return new DisabledModelGateway();
    return new OpenAiCompatibleGateway({
      baseUrl: preset.baseUrl,
      apiKey,
      model,
      timeoutMilliseconds: preset.timeoutMilliseconds,
    });
  }

  public async refresh() {
    const [presets, usages] = await Promise.all([
      this.repository.listPresets(),
      this.repository.listUsageSettings(),
    ]);
    const next = new Map<ModelPipeline, RuntimeSelection>();
    for (const usage of usages) {
      const preset = presets.find((item) => item.id === usage.presetId);
      if (!preset) {
        const useEnvironmentFallback = usage.updatedAt === null && this.fallbackGateway.describe().available;
        const gateway = useEnvironmentFallback ? this.fallbackGateway : new DisabledModelGateway();
        const fallback = gateway.describe();
        next.set(usage.pipeline, {
          gateway,
          description: {
            ...fallback,
            presetId: null,
            presetName: useEnvironmentFallback ? "环境变量配置" : null,
          },
        });
        continue;
      }
      const model = usage.model || preset.model;
      const gateway = this.gatewayFor(preset, model, usage.reasoningEffort);
      next.set(usage.pipeline, {
        gateway,
        description: {
          available: gateway.describe().available,
          provider: preset.providerType,
          model,
          presetId: preset.id,
          presetName: preset.name,
        },
      });
    }
    this.presets = presets;
    this.usages = usages;
    this.selections = next;
  }

  public describe(pipeline: ModelPipeline = "character_reply") {
    const description = this.selectionFor(pipeline).description;
    return { available: description.available, provider: description.provider, model: description.model };
  }

  public async complete(request: ModelCompletionRequest, options?: ModelCompletionOptions) {
    const selection = this.selectionFor(request.pipeline);
    if (!selection.description.available) {
      throw new ModelGatewayError("MODEL_NOT_CONFIGURED", `尚未配置 ${request.pipeline} 模型用途`);
    }
    return selection.gateway.complete(request, options);
  }

  public snapshot() {
    const runtimeByPipeline = Object.fromEntries(pipelines.map((pipeline) => [
      pipeline,
      this.selectionFor(pipeline).description,
    ])) as Record<ModelPipeline, ModelRuntimeDescription>;
    return ModelRuntimeSettingsSnapshotSchema.parse({
      presets: this.presets.map(({ apiKeyCiphertext: _secret, ...preset }) => preset),
      usages: this.usages,
      runtimeByPipeline,
    });
  }

  public async savePreset(request: SaveModelProviderPresetRequest) {
    const input = SaveModelProviderPresetRequestSchema.parse(request);
    await this.repository.savePreset(input);
    await this.refresh();
    return this.snapshot();
  }

  /**
   * 本机原生玩家的一次保存必须同时绑定回复与行动翻译，避免只配好一半后
   * 出现“能聊天但不能理解动作”的隐性残缺状态。
   */
  public async savePlayerConfiguration(request: SavePlayerModelConfigurationRequest) {
    const input = SavePlayerModelConfigurationRequestSchema.parse(request);
    const presetId = await this.repository.savePreset(input);
    await this.repository.saveUsageSetting({
      pipeline: "character_reply",
      presetId,
      model: input.model,
      reasoningEffort: input.reasoningEffort,
    });
    await this.repository.saveUsageSetting({
      pipeline: "action_translator",
      presetId,
      model: input.model,
      reasoningEffort: input.reasoningEffort,
    });
    await this.refresh();
    return this.snapshot();
  }

  public async deletePreset(id: string) {
    await this.repository.deletePreset(id);
    await this.refresh();
  }

  public async saveUsage(request: UpdateModelUsageSettingRequest) {
    const input = UpdateModelUsageSettingRequestSchema.parse(request);
    if (input.presetId && !this.presets.some((preset) => preset.id === input.presetId)) {
      throw new Error("模型用途引用了不存在的预设");
    }
    await this.repository.saveUsageSetting(input);
    await this.refresh();
    return this.snapshot();
  }

  private async resolveCatalogConfiguration(request: ModelCatalogRequest) {
    const input = ModelCatalogRequestSchema.parse(request);
    const saved = input.presetId ? this.presets.find((preset) => preset.id === input.presetId) : null;
    if (input.presetId && !saved) throw new Error("没有找到模型预设");
    const providerType = saved?.providerType ?? input.providerType;
    if (!providerType) throw new Error("请选择模型供应商");
    return {
      providerType,
      baseUrl: saved?.baseUrl ?? input.baseUrl ?? null,
      apiKey: input.apiKey || (saved ? this.repository.decryptApiKey(saved) : null),
    };
  }

  public async listModels(request: ModelCatalogRequest) {
    const configuration = await this.resolveCatalogConfiguration(request);
    if (configuration.providerType === "codex-subscription") {
      const models = await this.codexClient.listModels();
      return ModelCatalogResponseSchema.parse({
        providerType: configuration.providerType,
        models,
        account: "本机 ChatGPT 登录态",
      });
    }
    if (!configuration.baseUrl || !configuration.apiKey) {
      throw new Error("加载 OpenAI 兼容模型前必须填写 API 地址和 API Key");
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(modelsEndpointFor(configuration.baseUrl), {
        signal: controller.signal,
        headers: { authorization: `Bearer ${configuration.apiKey}` },
      });
      if (!response.ok) throw new Error(`模型目录返回 HTTP ${response.status}`);
      const payload = await response.json() as { data?: Array<{ id?: unknown }> };
      const models = (Array.isArray(payload.data) ? payload.data : [])
        .map((item) => String(item.id ?? "").trim())
        .filter(Boolean)
        .map((id) => ({ id, supportedReasoningEfforts: [], defaultReasoningEffort: null }));
      return ModelCatalogResponseSchema.parse({
        providerType: configuration.providerType,
        models,
        account: null,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  public async testConnection(request: ModelCatalogRequest) {
    const catalog = await this.listModels(request);
    return ModelConnectionTestResponseSchema.parse({
      ok: true,
      providerType: catalog.providerType,
      modelCount: catalog.models.length,
      message: catalog.providerType === "codex-subscription"
        ? `Codex 登录态可用，读取到 ${catalog.models.length} 个模型；本次没有生成文本或消耗模型回合。`
        : `API 连接可用，读取到 ${catalog.models.length} 个模型；本次没有生成文本。`,
    });
  }

  public close() {
    this.codexClient.close();
  }
}

export const createEnvironmentModelGateway = (config: ServerConfig): ModelGateway =>
  config.modelRuntime.provider === "openai-compatible"
    ? new OpenAiCompatibleGateway({
        baseUrl: config.modelRuntime.baseUrl!,
        apiKey: config.modelRuntime.apiKey!,
        model: config.modelRuntime.model!,
        timeoutMilliseconds: config.modelRuntime.timeoutMilliseconds,
      })
    : new DisabledModelGateway();

export const defaultModelConfigurationKeyPath = resolve("var/secrets/model-runtime.key");
