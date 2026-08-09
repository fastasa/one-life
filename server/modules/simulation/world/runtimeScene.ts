import {
  RoomSceneSchema,
  type RoomScene,
  type SceneObjectRuntimeState,
} from "../../../../shared/contracts/scene";

/**
 * 将场景定义与指定时刻的物件运行态合成为导航和交互使用的当前场景。
 * 运行态是位置、持有关系和可变 state 的正式真值；场景定义只提供静态属性。
 */
export const applyRuntimeObjectStates = (
  scene: RoomScene,
  states: readonly SceneObjectRuntimeState[],
  options: { includeProjectionHidden?: boolean } = {},
): RoomScene => {
  const byKey = new Map(
    states
      .filter((state) => state.roomId === scene.roomId)
      .map((state) => [state.objectKey, state]),
  );
  return RoomSceneSchema.parse({
    ...scene,
    objects: scene.objects.filter((object) => {
      const runtime = byKey.get(object.key);
      return options.includeProjectionHidden || runtime?.projectionVisibility !== "hidden";
    }).map((object) => {
      const runtime = byKey.get(object.key);
      return runtime ? {
        ...object,
        position: runtime.position,
        projectionVisibility: runtime.projectionVisibility,
        supportedActionKeys: runtime.supportedActionKeys,
        // 动态 state 由运行态整体拥有；不能把旧场景 JSON 的 drawerOpen/opened
        // 等占位键合并回正式 DTO。承载者和版本仍作为导航等旧消费方的只读投影。
        state: {
          ...runtime.state,
          carrierCharacterId: runtime.carrierCharacterId,
          stateVersion: runtime.stateVersion,
        },
      } : object;
    }),
  });
};
