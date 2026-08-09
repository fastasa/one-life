// @vitest-environment happy-dom
/// <reference lib="dom" />

import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import { resizeAutoGrowTextarea } from "../../../../../src/shared/ui/autoGrow";
import UiDisclosure from "../../../../../src/shared/ui/UiDisclosure.vue";
import UiRangeField from "../../../../../src/shared/ui/UiRangeField.vue";

describe("项目级 UI 基础控件", () => {
  it("折叠栏使用开源加减图标、ARIA 并只在展开时渲染内容", async () => {
    const wrapper = mount(UiDisclosure, {
      props: { title: "技能", count: "58 项" },
      slots: { default: "<p>技能内容</p>" },
    });
    const trigger = wrapper.get(".ui-disclosure-trigger");
    expect(trigger.attributes("aria-expanded")).toBe("false");
    expect(wrapper.get(".ui-disclosure-symbol .ui-icon").attributes("style")).toContain("plus.svg");
    expect(wrapper.text()).not.toContain("技能内容");

    await trigger.trigger("click");
    expect(trigger.attributes("aria-expanded")).toBe("true");
    expect(wrapper.get(".ui-disclosure-symbol .ui-icon").attributes("style")).toContain("minus.svg");
    expect(wrapper.text()).toContain("技能内容");
  });

  it("滑块两侧按步长微调，并在指针拖入中心磁吸区时回中", async () => {
    const wrapper = mount(UiRangeField, {
      props: { modelValue: 49, label: "信任" },
    });
    const buttons = wrapper.findAll(".ui-range-step");
    await buttons[1]!.trigger("click");
    expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual([50]);

    const range = wrapper.get('input[type="range"]');
    await range.trigger("pointerdown");
    await range.setValue(47);
    expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual([50]);
    await range.trigger("pointerup");
    await range.setValue(47);
    expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual([47]);
  });

  it("多行输入自动增高，到达上限后才内部滚动", () => {
    const textarea = document.createElement("textarea");
    textarea.style.minHeight = "36px";
    textarea.style.maxHeight = "80px";
    Object.defineProperty(textarea, "scrollHeight", { configurable: true, value: 120 });
    document.body.append(textarea);
    resizeAutoGrowTextarea(textarea);
    expect(textarea.style.height).toBe("80px");
    expect(textarea.style.overflowY).toBe("auto");

    Object.defineProperty(textarea, "scrollHeight", { configurable: true, value: 60 });
    resizeAutoGrowTextarea(textarea);
    expect(textarea.style.height).toBe("60px");
    expect(textarea.style.overflowY).toBe("hidden");
    textarea.remove();
  });
});
