// @vitest-environment happy-dom
/// <reference lib="dom" />

import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import type { CharacterCatalogs } from "../../../../../shared/contracts/character";
import { createCharacterDraft } from "../../../../../src/features/developer/characterDraft";
import CharacterDevelopmentForm from "../../../../../src/features/developer/components/CharacterDevelopmentForm.vue";

const catalogs: CharacterCatalogs = {
  skills: [],
  bodyParts: [],
  appearanceComponents: [],
  decisionTendencyKeys: ["trust", "riskTolerance", "autonomy", "compassion", "socialApproach", "discipline"],
};

describe("CharacterDevelopmentForm", () => {
  it("直接收集必填起始年龄并写回角色草稿", async () => {
    const draft = createCharacterDraft(catalogs, "player_direct");
    const wrapper = mount(CharacterDevelopmentForm, {
      props: { title: "玩家", draft, catalogs },
    });
    const ageInput = wrapper.get('input[type="number"][min="0"][max="150"]');
    expect(ageInput.attributes("required")).toBeDefined();
    expect(draft.startingAgeYears).toBe(18);
    await ageInput.setValue("27");
    expect(draft.startingAgeYears).toBe(27);
  });

  it("使用项目滑块、加减号折叠和自动增高文本框", async () => {
    const draft = createCharacterDraft(catalogs, "player_direct");
    const wrapper = mount(CharacterDevelopmentForm, {
      props: { title: "玩家", draft, catalogs },
    });

    expect(wrapper.find('input[type="range"]').exists()).toBe(false);
    expect(wrapper.find("details").exists()).toBe(false);
    const tendency = wrapper.findAll(".ui-disclosure")[0]!;
    expect(tendency.get(".ui-disclosure-trigger").attributes("aria-expanded")).toBe("false");
    expect(tendency.get(".ui-disclosure-symbol .ui-icon").attributes("style")).toContain("plus.svg");
    await tendency.get(".ui-disclosure-trigger").trigger("click");
    expect(tendency.get(".ui-disclosure-symbol .ui-icon").attributes("style")).toContain("minus.svg");
    expect(tendency.find(".ui-range-field").exists()).toBe(true);
    expect(wrapper.get("textarea").attributes("data-auto-grow-bound")).toBe("true");
    expect(wrapper.text()).not.toContain("只供回复模型使用");
  });
});
