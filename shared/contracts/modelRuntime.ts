import { z } from "zod";

import { ModelPipelineSchema } from "./conversation";

export const ModelProviderTypeSchema = z.enum([
  "openai-compatible",
  "codex-subscription",
]);
export type ModelProviderType = z.infer<typeof ModelProviderTypeSchema>;

export const ModelReasoningEffortSchema = z.enum([
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);
export type ModelReasoningEffort = z.infer<typeof ModelReasoningEffortSchema>;

export const ModelProviderPresetSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(80),
  providerType: ModelProviderTypeSchema,
  baseUrl: z.string().url().nullable(),
  model: z.string().trim().min(1).max(160),
  hasApiKey: z.boolean(),
  timeoutMilliseconds: z.number().int().min(1_000).max(600_000),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ModelProviderPreset = z.infer<typeof ModelProviderPresetSchema>;

export const ModelUsageSettingSchema = z.object({
  pipeline: ModelPipelineSchema,
  presetId: z.uuid().nullable(),
  model: z.string().trim().max(160).nullable(),
  reasoningEffort: ModelReasoningEffortSchema.nullable(),
  updatedAt: z.iso.datetime().nullable(),
});
export type ModelUsageSetting = z.infer<typeof ModelUsageSettingSchema>;

export const ModelRuntimeDescriptionSchema = z.object({
  available: z.boolean(),
  provider: z.string(),
  model: z.string(),
  presetId: z.uuid().nullable(),
  presetName: z.string().nullable(),
});
export type ModelRuntimeDescription = z.infer<typeof ModelRuntimeDescriptionSchema>;

export const ModelRuntimeSettingsSnapshotSchema = z.object({
  presets: z.array(ModelProviderPresetSchema),
  usages: z.array(ModelUsageSettingSchema),
  runtimeByPipeline: z.record(ModelPipelineSchema, ModelRuntimeDescriptionSchema),
});
export type ModelRuntimeSettingsSnapshot = z.infer<typeof ModelRuntimeSettingsSnapshotSchema>;

export const SaveModelProviderPresetRequestSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(80),
  providerType: ModelProviderTypeSchema,
  baseUrl: z.string().trim().url().nullable(),
  apiKey: z.string().trim().max(8_000).optional(),
  clearApiKey: z.boolean().default(false),
  model: z.string().trim().min(1).max(160),
  timeoutMilliseconds: z.number().int().min(1_000).max(600_000).default(120_000),
}).superRefine((value, context) => {
  if (value.providerType === "openai-compatible" && !value.baseUrl) {
    context.addIssue({ code: "custom", path: ["baseUrl"], message: "OpenAI 兼容预设必须填写 API 地址" });
  }
  if (value.providerType === "codex-subscription" && value.baseUrl !== null) {
    context.addIssue({ code: "custom", path: ["baseUrl"], message: "Codex 订阅桥不读取 HTTP API 地址" });
  }
});
export type SaveModelProviderPresetRequest = z.infer<typeof SaveModelProviderPresetRequestSchema>;

export const UpdateModelUsageSettingRequestSchema = z.object({
  pipeline: ModelPipelineSchema,
  presetId: z.uuid().nullable(),
  model: z.string().trim().max(160).nullable().default(null),
  reasoningEffort: ModelReasoningEffortSchema.nullable().default(null),
});
export type UpdateModelUsageSettingRequest = z.infer<typeof UpdateModelUsageSettingRequestSchema>;

export const ModelCatalogRequestSchema = z.object({
  presetId: z.uuid().optional(),
  providerType: ModelProviderTypeSchema.optional(),
  baseUrl: z.string().trim().url().nullable().optional(),
  apiKey: z.string().trim().max(8_000).optional(),
});
export type ModelCatalogRequest = z.infer<typeof ModelCatalogRequestSchema>;

export const ModelCatalogEntrySchema = z.object({
  id: z.string().trim().min(1).max(160),
  supportedReasoningEfforts: z.array(z.object({
    reasoningEffort: ModelReasoningEffortSchema,
    description: z.string().optional(),
  })).default([]),
  defaultReasoningEffort: ModelReasoningEffortSchema.nullable().default(null),
});
export type ModelCatalogEntry = z.infer<typeof ModelCatalogEntrySchema>;

export const ModelCatalogResponseSchema = z.object({
  providerType: ModelProviderTypeSchema,
  models: z.array(ModelCatalogEntrySchema),
  account: z.string().nullable(),
});
export type ModelCatalogResponse = z.infer<typeof ModelCatalogResponseSchema>;

export const ModelConnectionTestResponseSchema = z.object({
  ok: z.literal(true),
  providerType: ModelProviderTypeSchema,
  message: z.string(),
  modelCount: z.number().int().nonnegative(),
});

export const DeleteModelProviderPresetResponseSchema = z.object({ deleted: z.literal(true) });

export const PlayerModelProviderTemplateSchema = z.object({
  key: z.enum(["openai", "deepseek", "zhipu", "minimax", "custom", "codex-subscription"]),
  displayName: z.string().min(1),
  providerType: ModelProviderTypeSchema,
  baseUrl: z.string().url().nullable(),
  defaultModel: z.string().min(1),
  apiKeyRequired: z.boolean(),
});

export const PLAYER_MODEL_PROVIDER_TEMPLATES = PlayerModelProviderTemplateSchema.array().parse([
  { key: "openai", displayName: "OpenAI", providerType: "openai-compatible", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-5.4", apiKeyRequired: true },
  { key: "deepseek", displayName: "DeepSeek", providerType: "openai-compatible", baseUrl: "https://api.deepseek.com", defaultModel: "deepseek-v4-pro", apiKeyRequired: true },
  { key: "zhipu", displayName: "智谱 GLM", providerType: "openai-compatible", baseUrl: "https://open.bigmodel.cn/api/paas/v4", defaultModel: "glm-5.1", apiKeyRequired: true },
  { key: "minimax", displayName: "MiniMax", providerType: "openai-compatible", baseUrl: "https://api.minimaxi.com/v1", defaultModel: "MiniMax-M2.7", apiKeyRequired: true },
  { key: "custom", displayName: "自定义兼容接口", providerType: "openai-compatible", baseUrl: "https://api.openai.com/v1", defaultModel: "default", apiKeyRequired: true },
  { key: "codex-subscription", displayName: "Codex 本机订阅", providerType: "codex-subscription", baseUrl: null, defaultModel: "default", apiKeyRequired: false },
]);

export const PlayerModelSettingsResponseSchema = z.object({
  templates: z.array(PlayerModelProviderTemplateSchema),
  settings: ModelRuntimeSettingsSnapshotSchema,
});

export const SavePlayerModelConfigurationRequestSchema = SaveModelProviderPresetRequestSchema.extend({
  reasoningEffort: ModelReasoningEffortSchema.nullable().default(null),
});

export type PlayerModelSettingsResponse = z.infer<typeof PlayerModelSettingsResponseSchema>;
export type SavePlayerModelConfigurationRequest = z.infer<typeof SavePlayerModelConfigurationRequestSchema>;
