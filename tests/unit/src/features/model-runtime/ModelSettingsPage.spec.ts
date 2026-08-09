// @vitest-environment happy-dom
/// <reference lib="dom" />

import { randomUUID } from "node:crypto";

import { flushPromises, mount } from "@vue/test-utils";
import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";

const presetId = randomUUID();
const modelStore = reactive({
  snapshot: {
    presets: [{
      id: presetId,
      name: "Codex 本机订阅",
      providerType: "codex-subscription" as const,
      baseUrl: null,
      model: "default",
      hasApiKey: false,
      timeoutMilliseconds: 120_000,
      createdAt: "2026-08-03T00:00:00.000Z",
      updatedAt: "2026-08-03T00:00:00.000Z",
    }],
    usages: [
      { pipeline: "character_reply" as const, presetId, model: "gpt-5.4", reasoningEffort: "high" as const, updatedAt: "2026-08-03T00:00:00.000Z" },
      { pipeline: "action_translator" as const, presetId: null, model: null, reasoningEffort: null, updatedAt: null },
    ],
    runtimeByPipeline: {
      character_reply: { available: true, provider: "codex-subscription", model: "gpt-5.4", presetId, presetName: "Codex 本机订阅" },
      action_translator: { available: false, provider: "disabled", model: "unconfigured", presetId: null, presetName: null },
    },
  },
  catalog: null,
  catalogsByPresetId: {} as Record<string, {
    providerType: "codex-subscription";
    account: string;
    models: Array<{
      id: string;
      supportedReasoningEfforts: Array<{ reasoningEffort: "low" | "medium" | "high"; description: string }>;
      defaultReasoningEffort: "medium";
    }>;
  }>,
  busy: false,
  error: null,
  notice: null,
  load: vi.fn().mockResolvedValue(undefined),
  savePreset: vi.fn(),
  deletePreset: vi.fn(),
  saveUsage: vi.fn().mockResolvedValue(undefined),
  loadCatalog: vi.fn().mockImplementation(async ({ presetId }: { presetId?: string }) => {
    const catalog = {
      providerType: "codex-subscription" as const,
      account: "本机 ChatGPT 登录态",
      models: [
        {
          id: "gpt-5.4",
          supportedReasoningEfforts: [
            { reasoningEffort: "low" as const, description: "更快" },
            { reasoningEffort: "medium" as const, description: "均衡" },
            { reasoningEffort: "high" as const, description: "高质量" },
          ],
          defaultReasoningEffort: "medium" as const,
        },
        {
          id: "gpt-5.4-mini",
          supportedReasoningEfforts: [{ reasoningEffort: "low" as const, description: "低延迟" }],
          defaultReasoningEffort: "medium" as const,
        },
      ],
    };
    modelStore.catalog = catalog as never;
    if (presetId) modelStore.catalogsByPresetId[presetId] = catalog;
    return catalog;
  }),
  testConnection: vi.fn(),
});

vi.mock("../../../../../src/features/model-runtime/stores/modelSettingsStore", () => ({
  useModelSettingsStore: () => modelStore,
}));

describe("ModelSettingsPage", () => {
  it("展示 Codex 预设并省略解释卡，把供应商预设与模型用途分开", async () => {
    const page = (await import("../../../../../src/features/model-runtime/pages/ModelSettingsPage.vue")).default;
    const wrapper = mount(page, {
      global: { stubs: { RouterLink: { template: "<a><slot /></a>" } } },
    });
    await flushPromises();

    expect(wrapper.text()).toContain("Codex（订阅桥）");
    expect(wrapper.text()).not.toContain("订阅桥免密钥");
    expect(wrapper.text()).not.toContain("请输入 API Key");
    expect(wrapper.findAll(".settings-tabs button")[0]!.attributes("aria-pressed")).toBe("true");
    expect(wrapper.get(".preset-row").attributes("aria-pressed")).toBe("true");
    expect(wrapper.findAll(".provider-cards button")[0]!.attributes("aria-pressed")).toBe("true");

    await wrapper.findAll(".settings-tabs button")[1]!.trigger("click");
    expect(wrapper.findAll(".settings-tabs button")[1]!.attributes("aria-pressed")).toBe("true");
    expect(wrapper.text()).toContain("角色回复");
    expect(wrapper.text()).toContain("行动翻译");
    expect(wrapper.text()).toContain("codex-subscription / gpt-5.4");

    const saveButtons = wrapper.findAll(".save-usage");
    await saveButtons[0]!.trigger("click");
    expect(modelStore.saveUsage).toHaveBeenCalledWith(expect.objectContaining({
      pipeline: "character_reply",
      presetId,
      model: "gpt-5.4",
      reasoningEffort: "high",
    }));
    wrapper.unmount();
  });

  it("可以嵌入地图左展侧栏，不重复渲染页面级标题和返回入口", async () => {
    const page = (await import("../../../../../src/features/model-runtime/pages/ModelSettingsPage.vue")).default;
    const wrapper = mount(page, {
      props: { embedded: true },
      global: { stubs: { RouterLink: { template: "<a><slot /></a>" } } },
    });
    await flushPromises();

    expect(wrapper.get(".model-settings-shell").classes()).toContain("embedded");
    expect(wrapper.find(".settings-topbar").exists()).toBe(false);
    expect(wrapper.find(".back-link").exists()).toBe(false);
    expect(wrapper.text()).toContain("供应商预设");
    wrapper.unmount();
  });

  it("加载目录后用真实下拉选择预设模型、用途模型与该模型支持的努力程度", async () => {
    const page = (await import("../../../../../src/features/model-runtime/pages/ModelSettingsPage.vue")).default;
    const wrapper = mount(page, {
      global: { stubs: { RouterLink: { template: "<a><slot /></a>" } } },
    });
    await flushPromises();

    await wrapper.get(".model-picker-field button").trigger("click");
    await flushPromises();
    const presetModel = wrapper.get(".model-picker-field select");
    expect(presetModel.findAll("option").map((option) => option.text())).toContain("gpt-5.4-mini");
    await presetModel.setValue("gpt-5.4-mini");
    expect((presetModel.element as HTMLSelectElement).value).toBe("gpt-5.4-mini");

    await wrapper.findAll(".settings-tabs button")[1]!.trigger("click");
    const firstUsage = wrapper.findAll(".usage-card")[0]!;
    await firstUsage.get(".model-picker-shell button").trigger("click");
    await flushPromises();
    const usageModel = firstUsage.get(".model-picker-shell select");
    expect(usageModel.findAll("option").map((option) => option.text()).join(" ")).toContain("gpt-5.4-mini");
    await usageModel.setValue("gpt-5.4-mini");
    const effort = firstUsage.findAll("select")[2]!;
    expect(effort.findAll("option").map((option) => option.text())).toContain("低");
    expect(effort.findAll("option").map((option) => option.text())).not.toContain("高");
    wrapper.unmount();
  });

  it("删除预设使用项目内二次确认，不调用浏览器原生确认框", async () => {
    const page = (await import("../../../../../src/features/model-runtime/pages/ModelSettingsPage.vue")).default;
    const wrapper = mount(page, {
      attachTo: document.body,
      global: { stubs: { RouterLink: { template: "<a><slot /></a>" } } },
    });
    await flushPromises();

    await wrapper.get(".form-actions .danger").trigger("click");
    expect(wrapper.text()).toContain("确认删除“Codex 本机订阅”？");
    expect(modelStore.deletePreset).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(wrapper.get(".confirm-delete").element);
    await wrapper.findAll(".form-actions button").find((button) => button.text() === "取消")!.trigger("click");
    expect(document.activeElement).toBe(wrapper.get(".form-actions .danger").element);
    await wrapper.get(".form-actions .danger").trigger("click");
    await wrapper.get(".confirm-delete").trigger("click");
    expect(modelStore.deletePreset).toHaveBeenCalledWith(presetId);
    wrapper.unmount();
  });
});
