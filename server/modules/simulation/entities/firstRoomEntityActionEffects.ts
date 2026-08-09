import type { SceneObjectRuntimeState } from "../../../../shared/contracts/scene";
import type { RunningAction } from "../../../../shared/contracts/simulation";

type Result = {
  handled: boolean;
  states: SceneObjectRuntimeState[];
  reasonCode?: string;
};

const replace = (
  states: SceneObjectRuntimeState[],
  objectKey: string,
  update: (state: SceneObjectRuntimeState) => SceneObjectRuntimeState,
) => states.map((state) => state.objectKey === objectKey ? update(state) : state);

const withDynamicOpenAction = (
  state: SceneObjectRuntimeState,
  isOpen: boolean,
): SceneObjectRuntimeState => ({
  ...state,
  supportedActionKeys: [
    ...state.supportedActionKeys.filter((key) => key !== "open_entity" && key !== "close_entity"),
    isOpen ? "close_entity" : "open_entity",
  ],
});

/**
 * 世界实体组件状态机。行为只依赖运行态组件投影，不依赖第一房间对象键；
 * 仍未迁移、没有 locationProjection 的旧场景对象继续交给旧状态机。
 */
export const applyFirstRoomEntityActionEffect = (
  states: SceneObjectRuntimeState[],
  action: RunningAction,
  updatedAt: string,
): Result => {
  const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
  if (!objectKey) return { handled: false, states };
  const target = states.find((state) => state.objectKey === objectKey);
  if (!target || target.locationProjection === undefined) return { handled: false, states };

  if (action.actionKey === "open_entity" || action.actionKey === "close_entity") {
    if (!target.supportedActionKeys.includes(action.actionKey)) return { handled: false, states };
    if (target.projectionVisibility === "hidden") {
      return { handled: true, states, reasonCode: "entity_hidden_before_completion" };
    }
    const isOpen = action.actionKey === "open_entity";
    return {
      handled: true,
      states: replace(states, objectKey, (state) => withDynamicOpenAction({
        ...state,
        state: { ...state.state, isOpen },
        stateVersion: state.stateVersion + 1,
        updatedAt,
      }, isOpen)),
    };
  }

  if (action.actionKey !== "search_container" || !target.supportedActionKeys.includes("search_container")) {
    return { handled: false, states };
  }
  if (target.state.isOpen !== true) {
    return { handled: true, states, reasonCode: "container_closed_before_completion" };
  }

  let next = replace(states, objectKey, (state) => ({
    ...state,
    state: { ...state.state, searched: true },
    stateVersion: state.stateVersion + 1,
    updatedAt,
  }));
  for (const child of next) {
    const location = child.locationProjection;
    if (location?.kind !== "in_entity" || !("parentObjectKey" in location)
      || location.parentObjectKey !== objectKey || child.state.revealed !== false) continue;
    next = replace(next, child.objectKey, (state) => ({
      ...state,
      state: { ...state.state, revealed: true },
      intrinsicObservationExposure: "exposed",
      stateVersion: state.stateVersion + 1,
      updatedAt,
    }));
  }
  return { handled: true, states: next };
};
