import { describe, expect, it } from "vitest";

import {
  AuthoredWorldEventRequestSchema,
  WorldEventFactSchema,
  WorldHistorySchema,
} from "../../../shared/contracts/worldEvent";

const actorId = "00000000-0000-4000-8000-000000000011";
const ownerId = "00000000-0000-4000-8000-000000000012";
const entityId = "00000000-0000-4000-8000-000000000021";
const roomId = "00000000-0000-4000-8000-000000000031";

describe("统一世界事件契约", () => {
  it("要求主要行动者、来源、地点和结构化效果共同冻结", () => {
    const fact = WorldEventFactSchema.parse({
      schemaVersion: 1,
      actionKey: "object.transfer",
      summary: "甲把戒指交给了乙。",
      actorCharacterId: actorId,
      occurredAtWorldTime: "2026-08-09T04:00:00.000Z",
      outcomeKey: "exchanged",
      characters: [
        { characterId: actorId, role: "actor" },
        { characterId: ownerId, role: "recipient" },
      ],
      entities: [{ entityId, role: "trade_good" }],
      places: [{ roomId, role: "primary" }],
      effects: [{
        kind: "ownership_transfer",
        entityId,
        previousOwnerCharacterId: actorId,
        nextOwnerCharacterId: ownerId,
        ownershipKind: "owned",
      }],
      provenance: { sourceKind: "authored", sourceReference: "test.transfer", submittedBy: "developer" },
      payload: { kind: "authored", details: {}, rulesVersion: 1 },
    });
    expect(fact.effects[0]).toMatchObject({ kind: "ownership_transfer", nextOwnerCharacterId: ownerId });
    expect(WorldEventFactSchema.safeParse({
      ...fact,
      characters: [{ characterId: ownerId, role: "recipient" }],
    }).success).toBe(false);
    expect(WorldEventFactSchema.safeParse({
      ...fact,
      entities: [],
    }).success).toBe(false);
    expect(WorldEventFactSchema.safeParse({
      ...fact,
      characters: [{ characterId: actorId, role: "actor" }],
    }).success).toBe(false);
  });

  it("作者入口不能提交没有地点或不稳定键的半条事件", () => {
    const base = {
      sourceKey: "authored.transfer.01",
      actionKey: "object.transfer",
      summary: "甲把戒指交给了乙。",
      actorCharacterId: actorId,
      occurredAtWorldTime: "2026-08-09T04:00:00.000Z",
      outcomeKey: "exchanged",
      placeLinks: [{ roomId, role: "primary" }],
    };
    expect(AuthoredWorldEventRequestSchema.safeParse(base).success).toBe(true);
    expect(AuthoredWorldEventRequestSchema.safeParse({ ...base, placeLinks: [] }).success).toBe(false);
    expect(AuthoredWorldEventRequestSchema.safeParse({ ...base, actionKey: "不稳定动作" }).success).toBe(false);
  });

  it("角色、物件与地点查询共享同一响应形状和显式基础门禁", () => {
    const history = WorldHistorySchema.parse({
      target: { kind: "character", characterId: actorId },
      displayName: "甲",
      access: { mode: "basic", granted: true, requirements: [] },
      events: [],
      relationships: [{
        otherCharacterId: ownerId,
        otherDisplayName: "乙",
        status: "established",
        strength: 75,
        familiarity: 60,
        evidenceKinds: ["ownership_transfer"],
      }],
      ownership: [],
    });
    expect(history.access).toEqual({ mode: "basic", granted: true, requirements: [] });
  });
});
