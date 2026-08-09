<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from "vue";

import type {
  ModelProviderPreset,
  ModelProviderType,
  ModelReasoningEffort,
  SaveModelProviderPresetRequest,
} from "../../../../shared/contracts/modelRuntime";
import type { ModelPipeline } from "../../../../shared/contracts/conversation";
import UiIcon from "../../../shared/ui/UiIcon.vue";
import { useModelSettingsStore } from "../stores/modelSettingsStore";

withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });

type PresetDraft = {
  id?: string;
  name: string;
  providerType: ModelProviderType;
  baseUrl: string;
  apiKey: string;
  hasApiKey: boolean;
  model: string;
  timeoutMilliseconds: number;
};

const store = useModelSettingsStore();
const activeTab = ref<"presets" | "usages">("presets");
const selectedPresetId = ref<string | null>(null);
const deleteConfirmationId = ref<string | null>(null);
const deleteTriggerButton = ref<HTMLButtonElement | null>(null);
const confirmDeleteButton = ref<HTMLButtonElement | null>(null);
const draft = reactive<PresetDraft>({
  name: "Codex 订阅桥",
  providerType: "codex-subscription",
  baseUrl: "",
  apiKey: "",
  hasApiKey: false,
  model: "default",
  timeoutMilliseconds: 120_000,
});
const usageDrafts = reactive<Record<ModelPipeline, {
  presetId: string;
  model: string;
  reasoningEffort: ModelReasoningEffort | "";
}>>({
  character_reply: { presetId: "", model: "", reasoningEffort: "" },
  action_translator: { presetId: "", model: "", reasoningEffort: "" },
});

const activePresetCatalog = computed(() => draft.id
  ? store.catalogsByPresetId[draft.id] ?? null
  : store.catalog);
const presetModelOptions = computed(() => Array.from(new Set([
  ...(activePresetCatalog.value?.models.map((entry) => entry.id) ?? []),
  draft.model,
].filter(Boolean))));
const providerLabels: Record<ModelProviderType, string> = {
  "codex-subscription": "Codex（订阅桥）",
  "openai-compatible": "OpenAI 兼容",
};
const pipelineMeta: Record<ModelPipeline, { label: string }> = {
  character_reply: { label: "角色回复" },
  action_translator: { label: "行动翻译" },
};

const copyPresetToDraft = (preset: ModelProviderPreset) => {
  Object.assign(draft, {
    id: preset.id,
    name: preset.name,
    providerType: preset.providerType,
    baseUrl: preset.baseUrl ?? "",
    apiKey: "",
    hasApiKey: preset.hasApiKey,
    model: preset.model,
    timeoutMilliseconds: preset.timeoutMilliseconds,
  });
  store.catalog = null;
};

const selectPreset = (preset: ModelProviderPreset) => {
  deleteConfirmationId.value = null;
  selectedPresetId.value = preset.id;
  copyPresetToDraft(preset);
};

const newPreset = () => {
  deleteConfirmationId.value = null;
  selectedPresetId.value = null;
  Object.assign(draft, {
    id: undefined,
    name: "Codex 订阅桥",
    providerType: "codex-subscription",
    baseUrl: "",
    apiKey: "",
    hasApiKey: false,
    model: "default",
    timeoutMilliseconds: 120_000,
  });
  store.catalog = null;
};

const applyProvider = (providerType: ModelProviderType) => {
  draft.providerType = providerType;
  draft.baseUrl = providerType === "openai-compatible" ? "https://api.openai.com/v1" : "";
  draft.apiKey = "";
  draft.hasApiKey = false;
  draft.model = providerType === "codex-subscription" ? "default" : "";
  store.catalog = null;
};

const savePreset = async () => {
  const input: SaveModelProviderPresetRequest = {
    ...(draft.id ? { id: draft.id } : {}),
    name: draft.name,
    providerType: draft.providerType,
    baseUrl: draft.providerType === "openai-compatible" ? draft.baseUrl : null,
    ...(draft.apiKey ? { apiKey: draft.apiKey } : {}),
    clearApiKey: false,
    model: draft.model,
    timeoutMilliseconds: draft.timeoutMilliseconds,
  };
  const snapshot = await store.savePreset(input);
  if (!snapshot) return;
  const saved = snapshot.presets.find((preset) => preset.id === draft.id)
    ?? [...snapshot.presets].reverse().find((preset) => preset.name === draft.name);
  if (saved) selectPreset(saved);
};

const catalogRequest = () => draft.id
  ? { presetId: draft.id, ...(draft.apiKey ? { apiKey: draft.apiKey } : {}) }
  : {
      providerType: draft.providerType,
      baseUrl: draft.providerType === "openai-compatible" ? draft.baseUrl : null,
      ...(draft.apiKey ? { apiKey: draft.apiKey } : {}),
    };

const deletePreset = async () => {
  if (!draft.id) return;
  if (deleteConfirmationId.value !== draft.id) {
    deleteConfirmationId.value = draft.id;
    await nextTick();
    confirmDeleteButton.value?.focus();
    return;
  }
  await store.deletePreset(draft.id);
  deleteConfirmationId.value = null;
  const first = store.snapshot?.presets[0];
  if (first) selectPreset(first);
  else newPreset();
};

const cancelDelete = async () => {
  deleteConfirmationId.value = null;
  await nextTick();
  deleteTriggerButton.value?.focus();
};

const copyUsages = () => {
  if (!store.snapshot) return;
  for (const usage of store.snapshot.usages) {
    usageDrafts[usage.pipeline] = {
      presetId: usage.presetId ?? "",
      model: usage.model ?? "",
      reasoningEffort: usage.reasoningEffort ?? "",
    };
  }
};

const saveUsage = async (pipeline: ModelPipeline) => {
  const usage = usageDrafts[pipeline]!;
  await store.saveUsage({
    pipeline,
    presetId: usage.presetId || null,
    model: usage.model || null,
    reasoningEffort: usage.reasoningEffort || null,
  });
  copyUsages();
};

const usageDraft = (pipeline: ModelPipeline) => usageDrafts[pipeline]!;
const runtimeFor = (pipeline: ModelPipeline) => store.snapshot?.runtimeByPipeline[pipeline];
const presetForUsage = (pipeline: ModelPipeline) => store.snapshot?.presets.find((preset) =>
  preset.id === usageDraft(pipeline).presetId) ?? null;
const catalogForUsage = (pipeline: ModelPipeline) => {
  const presetId = usageDraft(pipeline).presetId;
  return presetId ? store.catalogsByPresetId[presetId] ?? null : null;
};
const modelOptionsForUsage = (pipeline: ModelPipeline) => {
  const usage = usageDraft(pipeline);
  const preset = presetForUsage(pipeline);
  const catalog = catalogForUsage(pipeline);
  return Array.from(new Set([
    ...(catalog?.models.map((entry) => entry.id) ?? []),
    preset?.model ?? "",
    usage.model,
  ].filter(Boolean)));
};
const selectedModelForUsage = (pipeline: ModelPipeline) => {
  const usage = usageDraft(pipeline);
  return usage.model || presetForUsage(pipeline)?.model || "";
};
const selectedCatalogModelForUsage = (pipeline: ModelPipeline) => catalogForUsage(pipeline)?.models.find((entry) =>
  entry.id === selectedModelForUsage(pipeline)) ?? null;
const effortOptionsForUsage = (pipeline: ModelPipeline) =>
  selectedCatalogModelForUsage(pipeline)?.supportedReasoningEfforts ?? [];
const effortLabel = (effort: ModelReasoningEffort) => ({
  minimal: "最少",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
})[effort];
const loadPresetCatalog = () => store.loadCatalog(catalogRequest());
const loadUsageCatalog = async (pipeline: ModelPipeline) => {
  const presetId = usageDraft(pipeline).presetId;
  if (!presetId) return;
  await store.loadCatalog({ presetId });
  const current = usageDraft(pipeline).reasoningEffort;
  if (current && !effortOptionsForUsage(pipeline).some((item) => item.reasoningEffort === current)) {
    usageDraft(pipeline).reasoningEffort = "";
  }
};
const selectUsagePreset = (pipeline: ModelPipeline, presetId: string) => {
  usageDrafts[pipeline] = { presetId, model: "", reasoningEffort: "" };
};
const selectUsageModel = (pipeline: ModelPipeline, model: string) => {
  usageDraft(pipeline).model = model;
  usageDraft(pipeline).reasoningEffort = "";
};

watch(() => store.snapshot, copyUsages);

onMounted(async () => {
  await store.load();
  copyUsages();
  const first = store.snapshot?.presets[0];
  if (first) selectPreset(first);
});
</script>

<template>
  <main :class="['model-settings-shell', { embedded }]">
    <header v-if="!embedded" class="settings-topbar">
      <h1>模型配置</h1>
      <RouterLink to="/" class="back-link">返回地图</RouterLink>
    </header>

    <nav class="settings-tabs" aria-label="模型配置页签">
      <button type="button" class="ui-state-button" :aria-pressed="activeTab === 'presets'" @click="activeTab = 'presets'">供应商预设</button>
      <button type="button" class="ui-state-button" :aria-pressed="activeTab === 'usages'" @click="activeTab = 'usages'">模型用途</button>
    </nav>

    <p v-if="store.error" class="feedback error">{{ store.error }}</p>
    <p v-if="store.notice" class="feedback success">{{ store.notice }}</p>

    <section v-if="activeTab === 'presets'" class="preset-layout">
      <aside class="preset-sidebar">
        <div class="sidebar-head"><strong>模型预设</strong><span>{{ store.snapshot?.presets.length ?? 0 }} 个</span></div>
        <button
          v-for="preset in store.snapshot?.presets ?? []"
          :key="preset.id"
          type="button"
          class="preset-row"
          :aria-pressed="preset.id === selectedPresetId"
          @click="selectPreset(preset)"
        >
          <strong>{{ preset.name }}</strong>
          <small>{{ providerLabels[preset.providerType] }} · {{ preset.model }}</small>
        </button>
        <button type="button" class="new-preset ui-button" @click="newPreset"><UiIcon name="plus" :size="14" />新建预设</button>
      </aside>

      <form class="preset-form" @submit.prevent="savePreset">
        <header><h2>预设配置</h2></header>

        <div class="provider-cards">
          <button
            v-for="providerType in (['codex-subscription', 'openai-compatible'] as const)"
            :key="providerType"
            type="button"
            class="ui-state-button"
            :aria-pressed="draft.providerType === providerType"
            @click="applyProvider(providerType)"
          >
            <strong>{{ providerLabels[providerType] }}</strong>
          </button>
        </div>

        <div class="form-grid">
          <label><span>预设名称</span><input v-model.trim="draft.name" maxlength="80" required></label>
          <label v-if="draft.providerType === 'openai-compatible'"><span>API 地址</span><input v-model.trim="draft.baseUrl" type="url" required></label>
          <label v-if="draft.providerType === 'openai-compatible'" class="wide">
            <span>API Key</span>
            <input v-model.trim="draft.apiKey" type="password" :placeholder="draft.hasApiKey ? '已保存；留空继续保留' : '请输入 API Key'">
            <small>{{ draft.hasApiKey ? '已有服务端密文；浏览器无法读取原值。' : '保存前会在服务端加密，不写入仓库或普通日志。' }}</small>
          </label>
          <label class="model-picker-field">
            <span>默认模型</span>
            <span class="model-picker-shell">
              <select v-model="draft.model" required>
                <option v-for="model in presetModelOptions" :key="model" :value="model">{{ model }}</option>
              </select>
              <button type="button" class="ui-button" :disabled="store.busy" @click="loadPresetCatalog">{{ store.busy ? '加载中…' : '加载模型' }}</button>
            </span>
          </label>
          <label><span>超时（毫秒）</span><input v-model.number="draft.timeoutMilliseconds" type="number" min="1000" max="600000" required></label>
        </div>

        <footer class="form-actions">
          <button type="button" class="ui-button" :disabled="store.busy" @click="store.testConnection(catalogRequest())">测试连接</button>
          <button v-if="draft.id && deleteConfirmationId !== draft.id" ref="deleteTriggerButton" type="button" class="ui-button ui-button--danger danger" :disabled="store.busy" @click="deletePreset">删除</button>
          <template v-else-if="draft.id">
            <span class="delete-confirmation" role="status">确认删除“{{ draft.name }}”？</span>
            <button type="button" class="ui-button" :disabled="store.busy" @click="cancelDelete">取消</button>
            <button ref="confirmDeleteButton" type="button" class="ui-button confirm-delete" :disabled="store.busy" @click="deletePreset">确认删除</button>
          </template>
          <button type="submit" class="ui-button ui-button--primary" :disabled="store.busy">保存预设</button>
        </footer>
      </form>
    </section>

    <section v-else class="usage-page">
      <header><h2>模型用途</h2></header>
      <article v-for="pipeline in (['character_reply', 'action_translator'] as const)" :key="pipeline" class="usage-card">
        <div class="usage-copy">
          <strong>{{ pipelineMeta[pipeline]!.label }}</strong>
          <span :class="['runtime-pill', { available: runtimeFor(pipeline)?.available }]">
            {{ runtimeFor(pipeline)?.available
              ? `${runtimeFor(pipeline)!.provider} / ${runtimeFor(pipeline)!.model}`
              : '当前停用' }}
          </span>
        </div>
        <label><span>预设</span><select :value="usageDraft(pipeline).presetId" @change="selectUsagePreset(pipeline, ($event.target as HTMLSelectElement).value)"><option value="">停用此用途</option><option v-for="preset in store.snapshot?.presets ?? []" :key="preset.id" :value="preset.id">{{ preset.name }}</option></select></label>
        <label class="usage-model-picker">
          <span>模型</span>
          <span class="model-picker-shell">
            <select
              :value="usageDraft(pipeline).model"
              :disabled="!usageDraft(pipeline).presetId"
              @change="selectUsageModel(pipeline, ($event.target as HTMLSelectElement).value)"
            >
              <option value="">跟随预设</option>
              <option v-for="model in modelOptionsForUsage(pipeline)" :key="`${pipeline}:${model}`" :value="model">{{ model }}</option>
            </select>
            <button type="button" class="ui-button" :disabled="store.busy || !usageDraft(pipeline).presetId" @click="loadUsageCatalog(pipeline)">{{ store.busy ? '加载中…' : '加载模型' }}</button>
          </span>
        </label>
        <label>
          <span>努力程度</span>
          <select v-model="usageDraft(pipeline).reasoningEffort" :disabled="!usageDraft(pipeline).presetId || !selectedCatalogModelForUsage(pipeline)">
            <option value="">模型默认</option>
            <option v-for="option in effortOptionsForUsage(pipeline)" :key="`${pipeline}:${option.reasoningEffort}`" :value="option.reasoningEffort">
              {{ effortLabel(option.reasoningEffort) }}
            </option>
          </select>
        </label>
        <button type="button" class="save-usage ui-button ui-button--primary" :disabled="store.busy" @click="saveUsage(pipeline)">保存并即时生效</button>
      </article>
    </section>
  </main>
</template>

<style scoped>
.model-settings-shell { min-height: 100vh; padding: 24px; color: var(--ui-text); background: #e9e9e3; --model-border: var(--ui-control-border); --model-muted: var(--ui-text-muted); --model-accent: var(--ui-olive-selected); }
.model-settings-shell.embedded { min-height: 0; padding: 16px 18px 24px; background: transparent; }
.settings-topbar { display: flex; align-items: center; justify-content: space-between; max-width: 1180px; margin: 0 auto 18px; }
.settings-topbar h1 { margin: 0; font-size: 22px; font-weight: 600; }
.back-link { padding: 8px 11px; border-radius: 6px; color: #4b554b; text-decoration: none; background: #f5f4ee; }.back-link:hover { background: var(--ui-olive-soft); }
.settings-tabs { display: flex; gap: 3px; max-width: 1180px; margin: 0 auto 14px; padding: 3px; border: 1px solid var(--model-border); border-radius: 7px; background: #dedfd9; }
.settings-tabs button { flex: 1; padding: 8px 12px; border: 0; border-radius: 5px; color: #656c65; background: transparent; }
.settings-tabs button:hover:not(:disabled) { background: var(--ui-olive-soft); }.settings-tabs button[aria-pressed="true"] { color: #f7f5ed; background: var(--model-accent); }
.feedback { max-width: 1180px; margin: 0 auto 12px; padding: 9px 11px; border: 1px solid var(--model-border); border-radius: 6px; }
.feedback.error { color: #824638; background: #f5e8e3; }.feedback.success { color: #42654b; background: #e4eee5; }
.preset-layout { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 12px; max-width: 1180px; margin: 0 auto; }
.preset-sidebar,.preset-form,.usage-page { border: 1px solid var(--model-border); border-radius: 8px; background: rgb(250 249 244 / 76%); }
.preset-sidebar { align-self: start; display: grid; gap: 5px; padding: 10px; }
.sidebar-head { display: flex; justify-content: space-between; padding: 3px 2px 7px; }.sidebar-head strong { font-weight: 500; }.sidebar-head span { color: var(--model-muted); font-size: 11px; }
.preset-row,.new-preset { display: grid; gap: 3px; width: 100%; padding: 9px; border: 0; border-radius: 6px; color: #454c45; text-align: left; background: #ebece6; }
.preset-row:hover:not(:disabled),.new-preset:hover:not(:disabled) { background: var(--ui-olive-soft); }.preset-row small { overflow: hidden; color: var(--model-muted); text-overflow: ellipsis; white-space: nowrap; }.preset-row[aria-pressed="true"] { color: #f8f7f1; background: var(--model-accent); }.preset-row[aria-pressed="true"] small { color: rgb(248 247 241 / 76%); }.new-preset { display: flex; align-items: center; justify-content: center; gap: 6px; color: var(--ui-olive-selected); text-align: center; background: transparent; }
.preset-form { padding: 16px; }.preset-form h2,.usage-page h2 { margin: 0 0 14px; font-size: 15px; font-weight: 500; }
.provider-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-bottom: 14px; }
.provider-cards button { padding: 11px; border: 0; border-radius: 6px; color: #505850; text-align: left; background: #ecece6; }.provider-cards button:hover:not(:disabled) { background: var(--ui-olive-soft); }.provider-cards button[aria-pressed="true"] { color: #f8f7f1; background: var(--model-accent); }.provider-cards strong { font-weight: 500; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 11px; }.form-grid label,.usage-card label { display: grid; gap: 5px; color: #5e655d; font-size: 11px; }
.form-grid small { color: var(--model-muted); }.wide { grid-column: 1 / -1; }
.model-picker-shell { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
.model-picker-shell button { min-width: 78px; white-space: nowrap; }
.form-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 16px; }.form-actions .danger { margin-right: auto; }
.delete-confirmation { align-self: center; margin-right: auto; color: var(--ui-danger); font-size: 11px; }.confirm-delete { color: #fff; background: var(--ui-danger); }.confirm-delete:hover:not(:disabled) { background: var(--ui-danger); }
.usage-page { max-width: 1180px; margin: 0 auto; padding: 16px; }.usage-card { display: grid; grid-template-columns: minmax(145px, .75fr) minmax(120px, .8fr) minmax(220px, 1.4fr) minmax(160px, 1fr) auto; gap: 9px; align-items: end; padding: 13px 0; border-top: 1px solid var(--model-border); }.usage-copy { display: grid; gap: 7px; align-self: center; }
.model-settings-shell.embedded .preset-layout { grid-template-columns: 160px minmax(0, 1fr); }
.model-settings-shell.embedded .usage-card { grid-template-columns: 1fr 1fr; }
.model-settings-shell.embedded .usage-copy, .model-settings-shell.embedded .usage-model-picker { grid-column: 1 / -1; }
.runtime-pill { display: inline-flex; width: fit-content; padding: 3px 6px; border-radius: 999px; color: #8a5145; background: #efe0dc; font-size: 9px; }.runtime-pill.available { color: #42654b; background: #dfeadf; }.save-usage { white-space: nowrap; }
@media (max-width: 1000px) { .preset-layout { grid-template-columns: 160px minmax(0, 1fr); }.usage-card { grid-template-columns: 1fr 1fr; }.usage-copy { grid-column: 1 / -1; }.usage-model-picker { grid-column: 1 / -1; } }
@media (max-width: 650px) { .model-settings-shell { padding: 14px; }.model-settings-shell.embedded { padding: 12px; }.settings-topbar { display: grid; gap: 10px; }.preset-layout,.form-grid,.provider-cards,.usage-card,.model-settings-shell.embedded .preset-layout,.model-settings-shell.embedded .usage-card { grid-template-columns: 1fr; }.model-settings-shell.embedded .usage-copy,.model-settings-shell.embedded .usage-model-picker { grid-column: auto; }.wide { grid-column: auto; }.form-actions { flex-wrap: wrap; }.form-actions .danger { margin-right: 0; } }
</style>
