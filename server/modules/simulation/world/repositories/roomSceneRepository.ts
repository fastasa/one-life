import { eq } from "drizzle-orm";

import {
  RoomSceneDefinitionSchema,
  RoomSceneSchema,
  type RoomScene,
  type RoomSceneDefinition,
} from "../../../../../shared/contracts/scene";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationRoomScenes } from "../../../../infrastructure/db/schema";
import { applyRuntimeObjectStates } from "../runtimeScene";
import { WorldEntityProjectionRepository } from "./worldEntityProjectionRepository";

const mapScene = (
  row: typeof simulationRoomScenes.$inferSelect,
  states: Awaited<ReturnType<WorldEntityProjectionRepository["findByRoomId"]>>,
): RoomScene => {
  const scene = RoomSceneSchema.parse({
    roomId: row.roomId,
    ...row.definition,
  });
  // repository 保留被容器遮蔽的对象，最终查询用当前内存态再次投影后才决定是否对外可见。
  return applyRuntimeObjectStates(scene, states, { includeProjectionHidden: true });
};

export class RoomSceneRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(
    roomId: string,
    definition: RoomSceneDefinition,
  ): Promise<RoomScene> {
    const parsed = RoomSceneDefinitionSchema.parse(definition);
    const [row] = await this.database
      .insert(simulationRoomScenes)
      .values({ roomId, definition: parsed })
      .returning();
    if (!row) throw new Error("创建房间场景后没有返回记录");
    return mapScene(row, []);
  }

  public async findByRoomId(roomId: string): Promise<RoomScene | null> {
    const [row] = await this.database
      .select()
      .from(simulationRoomScenes)
      .where(eq(simulationRoomScenes.roomId, roomId))
      .limit(1);
    if (!row) return null;
    const states = await new WorldEntityProjectionRepository(this.database).findByRoomId(roomId);
    return mapScene(row, states);
  }
}
