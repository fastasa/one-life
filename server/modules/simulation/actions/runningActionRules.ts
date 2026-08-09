import type { ActionChannel, RunningAction } from "../../../../shared/contracts/simulation";
import {
  actionParallelEfficiency,
  isActiveRunningAction,
} from "../../../../shared/rules/actionProgress";

export class ActionChannelConflictError extends Error {
  public constructor(public readonly channel: ActionChannel) {
    super(`行动通道 ${channel} 的占用总和会超过 1`);
    this.name = "ActionChannelConflictError";
  }
}

export const assertChannelsAvailable = (
  currentActions: readonly RunningAction[],
  requested: RunningAction["occupiedChannels"],
) => {
  const totals: Record<ActionChannel, number> = {
    locomotion: 0,
    hands: 0,
    voice: 0,
    attention: 0,
  };
  for (const action of currentActions.filter(isActiveRunningAction)) {
    for (const [channel, amount] of Object.entries(action.occupiedChannels)) {
      totals[channel as ActionChannel] += amount ?? 0;
    }
  }
  for (const [channel, amount] of Object.entries(requested)) {
    if (totals[channel as ActionChannel] + (amount ?? 0) > 1 + Number.EPSILON) {
      throw new ActionChannelConflictError(channel as ActionChannel);
    }
  }
};

export const advanceRunningActions = (
  actions: readonly RunningAction[],
  advancedWorldSeconds: number,
  worldTime: string,
): RunningAction[] => {
  if (advancedWorldSeconds <= 0) return [...actions];
  const activeByActor = new Map<string, RunningAction[]>();
  for (const action of actions) {
    if (!isActiveRunningAction(action)) continue;
    const actorActions = activeByActor.get(action.actorId) ?? [];
    actorActions.push(action);
    activeByActor.set(action.actorId, actorActions);
  }
  return actions.map((action) => {
    if (!isActiveRunningAction(action)) return action;
    const actorActions = activeByActor.get(action.actorId) ?? [action];
    const increment = (advancedWorldSeconds / action.durationWorldSeconds) * actionParallelEfficiency(action, actorActions);
    const progress = Math.min(1, action.progress + increment);
    return {
      ...action,
      status: progress >= 1 ? "completed" : "running",
      progress,
      lastAdvancedAtWorldTime: worldTime,
      endedAtWorldTime: progress >= 1 ? worldTime : null,
      reasonCode: progress >= 1 ? "duration_completed" : null,
    };
  });
};
