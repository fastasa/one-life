import { randomUUID } from "node:crypto";

import { asc, eq } from "drizzle-orm";

import {
  ModelProviderPresetSchema,
  ModelUsageSettingSchema,
  SaveModelProviderPresetRequestSchema,
  UpdateModelUsageSettingRequestSchema,
  type ModelProviderPreset,
  type SaveModelProviderPresetRequest,
  type UpdateModelUsageSettingRequest,
} from "../../../shared/contracts/modelRuntime";
import type { ModelPipeline } from "../../../shared/contracts/conversation";
import type { AppDatabase } from "../../infrastructure/db/client";
import { modelProviderPresets, modelUsageSettings } from "../../infrastructure/db/schema";
import { ModelSecretCipher } from "./modelSecretCipher";

export type InternalModelProviderPreset = ModelProviderPreset & { apiKeyCiphertext: string | null };

const pipelines: ModelPipeline[] = ["character_reply", "action_translator"];
const isoDate = (value: string) => new Date(value).toISOString();

export class ModelRuntimeSettingsRepository {
  public constructor(
    private readonly database: AppDatabase,
    private readonly cipher: ModelSecretCipher,
  ) {}

  public async listPresets(): Promise<InternalModelProviderPreset[]> {
    const rows = await this.database.select().from(modelProviderPresets).orderBy(asc(modelProviderPresets.createdAt));
    return rows.map((row) => ({
      ...ModelProviderPresetSchema.parse({
        id: row.id,
        name: row.name,
        providerType: row.providerType,
        baseUrl: row.baseUrl,
        model: row.model,
        hasApiKey: Boolean(row.apiKeyCiphertext),
        timeoutMilliseconds: row.timeoutMilliseconds,
        createdAt: isoDate(row.createdAt),
        updatedAt: isoDate(row.updatedAt),
      }),
      apiKeyCiphertext: row.apiKeyCiphertext,
    }));
  }

  public async listUsageSettings() {
    const rows = await this.database.select().from(modelUsageSettings);
    const byPipeline = new Map(rows.map((row) => [row.pipeline, row]));
    return pipelines.map((pipeline) => {
      const row = byPipeline.get(pipeline);
      return ModelUsageSettingSchema.parse({
        pipeline,
        presetId: row?.presetId ?? null,
        model: row?.model ?? null,
        reasoningEffort: row?.reasoningEffort ?? null,
        updatedAt: row?.updatedAt ? isoDate(row.updatedAt) : null,
      });
    });
  }

  public async savePreset(request: SaveModelProviderPresetRequest) {
    const input = SaveModelProviderPresetRequestSchema.parse(request);
    const id = input.id ?? randomUUID();
    const existing = input.id
      ? (await this.database.select().from(modelProviderPresets).where(eq(modelProviderPresets.id, input.id))).at(0)
      : null;
    let apiKeyCiphertext = existing?.apiKeyCiphertext ?? null;
    if (input.clearApiKey || input.providerType === "codex-subscription") apiKeyCiphertext = null;
    if (input.apiKey) apiKeyCiphertext = this.cipher.encrypt(input.apiKey);
    if (input.providerType === "openai-compatible" && !apiKeyCiphertext) {
      throw new Error("OpenAI 兼容预设必须填写 API Key，或保留已有密钥");
    }
    const now = new Date().toISOString();
    await this.database.insert(modelProviderPresets).values({
      id,
      name: input.name,
      providerType: input.providerType,
      baseUrl: input.baseUrl,
      apiKeyCiphertext,
      model: input.model,
      timeoutMilliseconds: input.timeoutMilliseconds,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: modelProviderPresets.id,
      set: {
        name: input.name,
        providerType: input.providerType,
        baseUrl: input.baseUrl,
        apiKeyCiphertext,
        model: input.model,
        timeoutMilliseconds: input.timeoutMilliseconds,
        updatedAt: now,
      },
    });
    return id;
  }

  public async deletePreset(id: string) {
    await this.database.delete(modelProviderPresets).where(eq(modelProviderPresets.id, id));
  }

  public async saveUsageSetting(request: UpdateModelUsageSettingRequest) {
    const input = UpdateModelUsageSettingRequestSchema.parse(request);
    const now = new Date().toISOString();
    await this.database.insert(modelUsageSettings).values({
      ...input,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: modelUsageSettings.pipeline,
      set: {
        presetId: input.presetId,
        model: input.model,
        reasoningEffort: input.reasoningEffort,
        updatedAt: now,
      },
    });
  }

  public decryptApiKey(preset: InternalModelProviderPreset) {
    return preset.apiKeyCiphertext ? this.cipher.decrypt(preset.apiKeyCiphertext) : null;
  }
}
