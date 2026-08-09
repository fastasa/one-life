import type {
  SimulationRuntimeHeartbeat,
  SimulationRuntimeSnapshot,
} from "../../../shared/contracts/simulation";

/** 无投影变化时只替换轻量时钟/连接状态，保留现有运行数组与对象引用。 */
export const mergeRuntimeHeartbeat = (
  current: SimulationRuntimeSnapshot | null,
  heartbeat: SimulationRuntimeHeartbeat,
): SimulationRuntimeSnapshot | null => {
  if (heartbeat.projection) return heartbeat.projection;
  if (!current) return null;
  return {
    ...current,
    clock: heartbeat.clock,
    connected: heartbeat.connected,
  };
};
