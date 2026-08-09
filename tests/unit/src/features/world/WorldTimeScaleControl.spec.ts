// @vitest-environment happy-dom
/// <reference lib="dom" />

import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import WorldTimeScaleControl from "../../../../../src/features/world/components/WorldTimeScaleControl.vue";

describe("WorldTimeScaleControl", () => {
  it("收起为圆形入口，展开后保留五个正式倍率点", async () => {
    const wrapper = mount(WorldTimeScaleControl, { props: { modelValue: 1 } });

    expect(wrapper.get(".scale-trigger").attributes("aria-expanded")).toBe("false");
    expect(wrapper.findAll(".scale-point")).toHaveLength(5);
    expect(wrapper.findAll(".scale-point").map((point) => point.attributes("aria-label"))).toEqual([
      "暂停 · 0 倍速",
      "0.5 倍速",
      "1 倍速",
      "1.5 倍速",
      "2 倍速",
    ]);
    expect(wrapper.get('.scale-point[aria-checked="true"]').attributes("aria-label")).toBe("1 倍速");

    await wrapper.trigger("mouseenter");
    expect(wrapper.classes()).toContain("expanded");
    expect(wrapper.get(".scale-label").text()).toBe("1×");
  });

  it("点击与键盘都只提交五档中的合法倍率", async () => {
    const wrapper = mount(WorldTimeScaleControl, { props: { modelValue: 1 } });
    await wrapper.findAll(".scale-point")[4]!.trigger("click");
    expect(wrapper.emitted("change")?.at(-1)).toEqual([2]);

    await wrapper.get(".scale-track").trigger("keydown", { key: "ArrowLeft" });
    expect(wrapper.emitted("change")?.at(-1)).toEqual([0.5]);
    await wrapper.get(".scale-track").trigger("keydown", { key: "Home" });
    expect(wrapper.emitted("change")?.at(-1)).toEqual([0]);
  });
});
