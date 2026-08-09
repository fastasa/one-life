import { and, asc, eq } from "drizzle-orm";

import { RoomInstanceSchema, type RoomInstance } from "../../../../../shared/contracts/world";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationRooms } from "../../../../infrastructure/db/schema";

const mapRoom = (row: typeof simulationRooms.$inferSelect): RoomInstance =>
  RoomInstanceSchema.parse({
    id: row.id,
    templateKey: row.templateKey,
    templateVersion: row.templateVersion,
    generatorKey: row.generatorKey,
    generatorVersion: row.generatorVersion,
    parameters: row.parameters,
    seed: row.seed,
    geometry: row.geometry,
    finishTier: row.finishTier,
  });

export class RoomRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(lifeId: string, room: RoomInstance): Promise<RoomInstance> {
    const parsed = RoomInstanceSchema.parse(room);
    const [row] = await this.database
      .insert(simulationRooms)
      .values({
        id: parsed.id,
        lifeId,
        templateKey: parsed.templateKey,
        templateVersion: parsed.templateVersion,
        generatorKey: parsed.generatorKey,
        generatorVersion: parsed.generatorVersion,
        parameters: parsed.parameters,
        seed: parsed.seed,
        geometry: parsed.geometry,
        finishTier: parsed.finishTier,
      })
      .returning();
    if (!row) throw new Error("创建房间后没有返回记录");
    return mapRoom(row);
  }

  public async findFirstInLife(lifeId: string): Promise<RoomInstance | null> {
    const [row] = await this.database
      .select()
      .from(simulationRooms)
      .where(eq(simulationRooms.lifeId, lifeId))
      .orderBy(asc(simulationRooms.createdAt), asc(simulationRooms.id))
      .limit(1);
    return row ? mapRoom(row) : null;
  }

  public async findAllInLife(lifeId: string): Promise<RoomInstance[]> {
    const rows = await this.database
      .select()
      .from(simulationRooms)
      .where(eq(simulationRooms.lifeId, lifeId))
      .orderBy(asc(simulationRooms.createdAt), asc(simulationRooms.id));
    return rows.map(mapRoom);
  }

  public async findByIdInLife(roomId: string, lifeId: string): Promise<RoomInstance | null> {
    const [row] = await this.database.select().from(simulationRooms).where(and(
      eq(simulationRooms.id, roomId),
      eq(simulationRooms.lifeId, lifeId),
    )).limit(1);
    return row ? mapRoom(row) : null;
  }
}
