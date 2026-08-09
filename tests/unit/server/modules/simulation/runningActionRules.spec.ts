import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { RunningAction } from "../../../../../shared/contracts/simulation";
import {
  ActionChannelConflictError,
  advanceRunningActions,
  assertChannelsAvailable,
} from "../../../../../server/modules/simulation/actions/runningActionRules";

const actorId = randomUUID();
const lifeId = randomUUID();
const time = "2026-08-02T08:00:00.000Z";
const action = (
  channels: RunningAction["occupiedChannels"],
  overrides: Partial<RunningAction> = {},
): RunningAction => ({
  id: randomUUID(), lifeId, actorId, actionKey: "development_channel_hold",
  idempotencyKey: randomUUID(), status: "running", occupiedChannels: channels,
  progress: 0, durationWorldSeconds: 10, input: {}, startedAtWorldTime: time,
  pathId: null,
  lastAdvancedAtWorldTime: time, endedAtWorldTime: null,
  interruptPolicyKey: "player_or_objective_failure_v1", reasonCode: null,
  rulesVersion: 1, checkpointVersion: 0, createdAt: time, updatedAt: time,
  ...overrides,
});

describe("运行行动通道与固定步推进", () => {
  it("允许移动与说话并行，但拒绝双手总占用超过 1", () => {
    const moving = action({ locomotion: 0.8, attention: 0.2 });
    expect(() => assertChannelsAvailable([moving], { voice: 1, attention: 0.2 })).not.toThrow();
    const hands = action({ hands: 1, attention: 0.4 });
    expect(() => assertChannelsAvailable([hands], { hands: 0.1 })).toThrow(ActionChannelConflictError);
  });

  it("并行注意占用降低进度，但不会让行动低于最低效率", () => {
    const primary = action({ locomotion: 0.8, attention: 0.4 });
    const voice = action({ voice: 1, attention: 0.4 });
    const advanced = advanceRunningActions([primary, voice], 1, "2026-08-02T08:00:01.000Z");
    expect(advanced[0]?.progress).toBeCloseTo(0.09, 8);
    expect(advanced[1]?.progress).toBeCloseTo(0.09, 8);
  });

  it("完成时写入世界结束时间，已完成行动不会重复推进", () => {
    const nearlyDone = action({ attention: 0.1 }, { progress: 0.95, durationWorldSeconds: 1 });
    const [completed] = advanceRunningActions([nearlyDone], 0.1, "2026-08-02T08:00:00.100Z");
    expect(completed).toMatchObject({ status: "completed", progress: 1, endedAtWorldTime: "2026-08-02T08:00:00.100Z" });
    expect(advanceRunningActions([completed!], 1, "2026-08-02T08:00:01.100Z")[0]).toEqual(completed);
  });
});
