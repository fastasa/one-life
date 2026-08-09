import type { RunningAction } from "../contracts/simulation";

const ACTIVE_STATUSES = new Set<RunningAction["status"]>(["planned", "running"]);

export const isActiveRunningAction = (action: RunningAction) => ACTIVE_STATUSES.has(action.status);

export const actionParallelEfficiency = (
  action: RunningAction,
  actorActions: readonly RunningAction[],
) => {
  const others = actorActions.filter((item) => item.id !== action.id && isActiveRunningAction(item));
  const otherAttention = others.reduce((sum, item) => sum + (item.occupiedChannels.attention ?? 0), 0);
  const otherHands = others.reduce((sum, item) => sum + (item.occupiedChannels.hands ?? 0), 0);
  return Math.max(0.5, 1 - otherAttention * 0.25 - otherHands * 0.15);
};
