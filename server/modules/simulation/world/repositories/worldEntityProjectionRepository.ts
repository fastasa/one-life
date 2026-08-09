import type { SceneObjectRuntimeState } from "../../../../../shared/contracts/scene";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { WorldEntityRepository } from "../../entities/repositories/worldEntityRepository";

/**
 * 房间与运行时使用的世界实体聚合投影入口。
 * 它只在统一世界实体真值和现有场景 DTO 之间转换，不保存第二份场景对象状态。
 */
export class WorldEntityProjectionRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async findByRoomId(roomId: string): Promise<SceneObjectRuntimeState[]> {
    return new WorldEntityRepository(this.database).findRoomProjectedStates(roomId);
  }

  public async findByRoomIds(roomIds: string[]): Promise<SceneObjectRuntimeState[]> {
    if (roomIds.length === 0) return [];
    const values: SceneObjectRuntimeState[] = [];
    for (const roomId of roomIds) values.push(...await this.findByRoomId(roomId));
    return values.sort((first, second) =>
      first.roomId.localeCompare(second.roomId) || first.objectKey.localeCompare(second.objectKey),
    );
  }

  public async findByKey(roomId: string, objectKey: string): Promise<SceneObjectRuntimeState | null> {
    return (await this.findByRoomId(roomId)).find((state) => state.objectKey === objectKey) ?? null;
  }

  public async saveMany(states: SceneObjectRuntimeState[]): Promise<void> {
    const byRoom = new Map<string, SceneObjectRuntimeState[]>();
    for (const state of states) {
      if (!state.locationProjection) {
        throw new Error(`场景物件 ${state.objectKey} 尚未进入统一世界实体位置真值`);
      }
      byRoom.set(state.roomId, [...(byRoom.get(state.roomId) ?? []), state]);
    }
    for (const roomStates of byRoom.values()) {
      await new WorldEntityRepository(this.database).saveProjectedStates(roomStates);
    }
  }
}
