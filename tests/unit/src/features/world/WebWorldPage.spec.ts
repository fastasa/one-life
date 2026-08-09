// @vitest-environment happy-dom
/// <reference lib="dom" />

import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";

const { worldStore } = vi.hoisted(() => ({
  worldStore: {
    snapshot: null,
    runtime: {
      connected: true,
      clock: {
        worldTime: "2026-08-06T12:00:00.000Z",
        selectedTimeScale: 1,
      },
    },
    conversation: null,
    lives: [],
    busy: false,
    error: null,
    initialize: vi.fn().mockResolvedValue(undefined),
    loadLife: vi.fn().mockResolvedValue(undefined),
    setTimeScale: vi.fn().mockResolvedValue(undefined),
    moveCharacter: vi.fn().mockResolvedValue(undefined),
    submitConversationEntry: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../../../../../src/features/developer/stores/developerStore", () => ({
  useDeveloperStore: () => worldStore,
}));

describe("WebWorldPage 输入焦点", () => {
  it("只有输入框聚焦时键盘才写字，点击地图后空格恢复世界控制", async () => {
    const page = (await import("../../../../../src/features/world/pages/WebWorldPage.vue")).default;
    const wrapper = mount(page, {
      attachTo: document.body,
      global: { stubs: { RouterLink: { template: "<a><slot /></a>" } } },
    });
    await flushPromises();

    const input = wrapper.get<HTMLInputElement>('.speech-row input');
    input.element.focus();
    await input.setValue("你好");
    await input.trigger("keydown", { code: "Space" });
    expect(input.element.value).toBe("你好");
    expect(worldStore.setTimeScale).not.toHaveBeenCalled();

    await wrapper.get(".world-placeholder").trigger("pointerdown");
    expect(document.activeElement).not.toBe(input.element);
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", bubbles: true }));
    await flushPromises();
    expect(worldStore.setTimeScale).toHaveBeenCalledWith(0);
    expect(input.element.value).toBe("你好");

    wrapper.unmount();
  });
});
