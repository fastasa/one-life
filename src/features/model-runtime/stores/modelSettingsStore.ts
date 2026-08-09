import { defineStore } from "pinia";

import {
  DeleteModelProviderPresetResponseSchema,
  ModelCatalogResponseSchema,
  ModelConnectionTestResponseSchema,
  ModelRuntimeSettingsSnapshotSchema,
  type ModelCatalogRequest,
  type ModelCatalogResponse,
  type ModelRuntimeSettingsSnapshot,
  type SaveModelProviderPresetRequest,
  type UpdateModelUsageSettingRequest,
} from "../../../../shared/contracts/modelRuntime";
import { requestJson } from "../../../shared/http/apiClient";

type ModelSettingsState = {
  snapshot: ModelRuntimeSettingsSnapshot | null;
  catalog: Awaited<ReturnType<typeof ModelCatalogResponseSchema.parse>> | null;
  catalogsByPresetId: Record<string, ModelCatalogResponse>;
  busy: boolean;
  error: string | null;
  notice: string | null;
};

export const useModelSettingsStore = defineStore("model-settings", {
  state: (): ModelSettingsState => ({
    snapshot: null,
    catalog: null,
    catalogsByPresetId: {},
    busy: false,
    error: null,
    notice: null,
  }),
  actions: {
    async run<T>(operation: () => Promise<T>) {
      this.busy = true;
      this.error = null;
      this.notice = null;
      try {
        return await operation();
      } catch (error) {
        this.error = error instanceof Error ? error.message : "模型配置操作失败";
        return null;
      } finally {
        this.busy = false;
      }
    },
    async load() {
      return this.run(async () => {
        this.snapshot = await requestJson("/api/developer/model-settings", ModelRuntimeSettingsSnapshotSchema);
        return this.snapshot;
      });
    },
    async savePreset(input: SaveModelProviderPresetRequest) {
      return this.run(async () => {
        this.snapshot = await requestJson(
          "/api/developer/model-presets",
          ModelRuntimeSettingsSnapshotSchema,
          { method: "PUT", body: JSON.stringify(input) },
        );
        this.notice = "模型预设已经保存；API Key 不会返回浏览器。";
        return this.snapshot;
      });
    },
    async deletePreset(id: string) {
      return this.run(async () => {
        await requestJson(
          `/api/developer/model-presets/${id}`,
          DeleteModelProviderPresetResponseSchema,
          { method: "DELETE" },
        );
        this.snapshot = await requestJson("/api/developer/model-settings", ModelRuntimeSettingsSnapshotSchema);
        delete this.catalogsByPresetId[id];
        this.notice = "模型预设已删除，引用它的模型用途已经自动停用。";
        return this.snapshot;
      });
    },
    async saveUsage(input: UpdateModelUsageSettingRequest) {
      return this.run(async () => {
        this.snapshot = await requestJson(
          `/api/developer/model-usages/${input.pipeline}`,
          ModelRuntimeSettingsSnapshotSchema,
          { method: "PUT", body: JSON.stringify(input) },
        );
        this.notice = "模型用途已经保存并即时生效。";
        return this.snapshot;
      });
    },
    async loadCatalog(input: ModelCatalogRequest) {
      return this.run(async () => {
        this.catalog = await requestJson(
          "/api/developer/model-catalog",
          ModelCatalogResponseSchema,
          { method: "POST", body: JSON.stringify(input) },
        );
        if (input.presetId) this.catalogsByPresetId[input.presetId] = this.catalog;
        this.notice = `读取到 ${this.catalog.models.length} 个可用模型。`;
        return this.catalog;
      });
    },
    async testConnection(input: ModelCatalogRequest) {
      return this.run(async () => {
        const result = await requestJson(
          "/api/developer/model-connection-test",
          ModelConnectionTestResponseSchema,
          { method: "POST", body: JSON.stringify(input) },
        );
        this.notice = result.message;
        return result;
      });
    },
  },
});
