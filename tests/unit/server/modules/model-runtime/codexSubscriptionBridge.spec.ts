import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import {
  buildCodexAppServerArgs,
  outputSchemaFor,
  prepareCodexBridgeRuntimeHome,
  renderCodexTurnInput,
} from "../../../../../server/modules/model-runtime/codexSubscriptionBridge";

const sourceHome = resolve(`var/test/codex-bridge-home-${process.pid}`);

afterAll(() => {
  rmSync(sourceHome, { recursive: true, force: true });
});

describe("One Life Codex 订阅桥边界", () => {
  it("只共享同一凭据文件，不继承原 Codex 全局角色指令", () => {
    mkdirSync(sourceHome, { recursive: true });
    const sourceAuth = resolve(sourceHome, "auth.json");
    writeFileSync(sourceAuth, '{"auth":"same-file"}', "utf8");
    writeFileSync(resolve(sourceHome, "AGENTS.md"), "这是不应继承的全局私人规则。", "utf8");

    const runtimeHome = prepareCodexBridgeRuntimeHome(sourceHome);
    const runtimeAuth = resolve(runtimeHome, "auth.json");
    expect(statSync(runtimeAuth).ino).toBe(statSync(sourceAuth).ino);
    expect(readFileSync(resolve(runtimeHome, "AGENTS.override.md"), "utf8")).toContain("only a text-generation bridge");
    expect(readFileSync(resolve(runtimeHome, "AGENTS.override.md"), "utf8")).not.toContain("全局私人规则");
  });

  it("关闭插件、应用、浏览器、电脑与联网能力", () => {
    const args = buildCodexAppServerArgs().join(" ");
    expect(args).toContain('web_search="disabled"');
    expect(args).toContain("features.plugins=false");
    expect(args).toContain("features.apps=false");
    expect(args).toContain("features.browser_use=false");
    expect(args).toContain("features.computer_use=false");
  });

  it("只把可见历史与本轮已验证事实送进文本输入", () => {
    const rendered = renderCodexTurnInput({
      pipeline: "character_reply",
      continuityKey: "character:test",
      system: "只扮演角色",
      stableCharacterContext: { name: "星依" },
      history: [{ role: "user", content: "你好" }, { role: "assistant", content: "你好呀" }],
      tailContext: { heard: true },
      outputContract: { intentKeys: [] },
      temperature: 0.8,
      maxTokens: 500,
    });
    expect(rendered).toContain("【用户或世界】\n你好");
    expect(rendered).toContain("【角色】\n你好呀");
    expect(rendered).toContain('"heard":true');
  });

  it("首次角色回复会把自然语言人格资料纳入订阅桥结构契约", () => {
    const schema = outputSchemaFor({
      pipeline: "character_reply",
      continuityKey: "character:test",
      system: "只扮演角色",
      stableCharacterContext: { name: "星依" },
      history: [],
      tailContext: { heard: true },
      outputContract: {
        intentKeys: [],
        required: ["reply", "intentKey", "personalityProfile"],
      },
      temperature: 0.8,
      maxTokens: 500,
    }) as { properties: Record<string, unknown>; required: string[] };
    expect(schema.properties.personalityProfile).toEqual({
      type: "string",
      minLength: 40,
      maxLength: 3_000,
    });
    expect(schema.required).toContain("personalityProfile");
  });

  it("普通角色回复不会被迫重复生成自然语言人格资料", () => {
    const schema = outputSchemaFor({
      pipeline: "character_reply",
      continuityKey: "character:test",
      system: "只扮演角色",
      stableCharacterContext: { name: "星依" },
      history: [],
      tailContext: { heard: true },
      outputContract: { intentKeys: [], required: ["reply", "intentKey"] },
      temperature: 0.8,
      maxTokens: 500,
    }) as { properties: Record<string, unknown>; required: string[] };
    expect(schema.properties.personalityProfile).toBeUndefined();
    expect(schema.required).toEqual(["reply", "intentKey"]);
  });
});
