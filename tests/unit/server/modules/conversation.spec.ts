import { describe, expect, it } from "vitest";

import { parseDeterministicCommand } from "../../../../server/modules/conversation/commandParser";
import { buildStableModelEnvelope } from "../../../../server/modules/model-runtime/stableEnvelope";
import { normalizeProviderUsage } from "../../../../server/modules/model-runtime/usage";
import { decideCharacterRequest } from "../../../../server/modules/simulation/personality/decisionRules";
import { DecisionTendencyKeySchema } from "../../../../shared/contracts/personality";
import { SubmitConversationEntryRequestSchema } from "../../../../shared/contracts/conversation";
import { SPEECH_CONTENT_MAX_LENGTH, StartSpeechRequestSchema } from "../../../../shared/contracts/perception";
import { extractRoleReplyPreview } from "../../../../server/application/conversation/conversationService";

describe("会话双管线纯规则", () => {
  it("优先确定性解析受控命令，并明确区分未启用行动", () => {
    expect(parseDeterministicCommand("/walk 6.5 2.2")).toMatchObject({
      kind: "matched",
      candidate: { actionKey: "walk_to", arguments: { xMeters: 6.5, yMeters: 2.2 } },
    });
    expect(parseDeterministicCommand("把箱子搬到 7, 4")).toMatchObject({
      kind: "matched",
      candidate: { actionKey: "move_object_to", arguments: { objectKey: "movable_box", xMeters: 7, yMeters: 4 } },
    });
    expect(parseDeterministicCommand("搜索柜子")).toMatchObject({
      kind: "matched",
      candidate: { actionKey: "search_container", arguments: { objectKey: "cabinet" } },
    });
    expect(parseDeterministicCommand("打开柜子")).toMatchObject({
      kind: "matched",
      candidate: { actionKey: "open_entity", arguments: { objectKey: "cabinet" } },
    });
    expect(parseDeterministicCommand("展开纸条")).toMatchObject({
      kind: "matched",
      candidate: { actionKey: "open_entity", arguments: { objectKey: "paper_note" } },
    });
    expect(parseDeterministicCommand("折起纸条")).toMatchObject({
      kind: "matched",
      candidate: { actionKey: "close_entity", arguments: { objectKey: "paper_note" } },
    });
    expect(parseDeterministicCommand("跳到墙上")).toEqual({ kind: "disabled", actionKey: "jump" });
    expect(parseDeterministicCommand("随便做点什么")).toEqual({ kind: "unrecognized" });
  });

  it("可变尾部不会改变稳定提示前缀哈希，但会改变请求包络哈希", () => {
    const base = {
      pipeline: "character_reply" as const,
      continuityKey: "character:test:v1",
      system: "稳定系统规则",
      stableCharacterContext: { name: "星依", contractVersion: 1 },
      history: [{ role: "user" as const, content: "[用户] 你好" }],
      outputContract: { type: "object" },
      temperature: 0.8,
      maxTokens: 500,
    };
    const first = buildStableModelEnvelope({ ...base, tailContext: { actionStatus: "running" } });
    const second = buildStableModelEnvelope({ ...base, tailContext: { actionStatus: "completed" } });
    expect(second.systemHash).toBe(first.systemHash);
    expect(second.messagePrefixHash).toBe(first.messagePrefixHash);
    expect(second.requestEnvelopeHash).not.toBe(first.requestEnvelopeHash);
  });

  it("只把供应商实际字段记为缓存证据", () => {
    expect(normalizeProviderUsage({
      prompt_tokens: 100,
      completion_tokens: 20,
      prompt_tokens_details: { cached_tokens: 80, cache_write_tokens: 10 },
    })).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 80,
      cacheCreationTokens: 10,
      evidence: "provider_reported",
    });
    expect(normalizeProviderUsage(undefined).evidence).toBe("provider_usage_missing");
  });

  it("所有实际发声入口共享同一个长度上限", () => {
    const actorId = "00000000-0000-4000-8000-000000000103";
    const content = "声".repeat(SPEECH_CONTENT_MAX_LENGTH);
    expect(StartSpeechRequestSchema.safeParse({
      actorId,
      idempotencyKey: "speech-limit",
      content,
      volume: "normal",
    }).success).toBe(true);
    expect(SubmitConversationEntryRequestSchema.safeParse({
      entryType: "character_request",
      actorId,
      targetCharacterId: "00000000-0000-4000-8000-000000000104",
      idempotencyKey: "conversation-speech-limit",
      content,
      volume: "normal",
    }).success).toBe(true);
    expect(StartSpeechRequestSchema.safeParse({
      actorId,
      idempotencyKey: "speech-over-limit",
      content: `${content}声`,
      volume: "normal",
    }).success).toBe(false);
  });

  it("只从流式 JSON 的 reply 字段提取可见文字，并正确处理转义与半截 Unicode", () => {
    expect(extractRoleReplyPreview('{"reply":"你好')).toBe("你好");
    expect(extractRoleReplyPreview('{"reply":"第一行\\n第二行\\"呀')).toBe('第一行\n第二行"呀');
    expect(extractRoleReplyPreview('{"reply":"星\\u4f9')).toBe("星");
    expect(extractRoleReplyPreview('{"intentKey":null')).toBe("");
  });

  it("角色请求决定可复现，并把接受与投入拆成两个回执", () => {
    const tendencies = DecisionTendencyKeySchema.options.map((key) => ({ key, value: 50 }));
    const input = {
      lifeId: "00000000-0000-4000-8000-000000000101",
      turnId: "00000000-0000-4000-8000-000000000102",
      actorId: "00000000-0000-4000-8000-000000000103",
      requestContent: "请快点走到箱子旁边",
      tendencies,
    };
    const first = decideCharacterRequest(input);
    const second = decideCharacterRequest(input);
    expect(second).toEqual(first);
    expect(first.receipts.map((receipt) => receipt.decisionKey)).toEqual([
      "accept_character_request",
      "request_effort",
    ]);
  });
});
