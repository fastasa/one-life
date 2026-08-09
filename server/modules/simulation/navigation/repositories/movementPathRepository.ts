import { asc, eq } from "drizzle-orm";

import { MovementPathSchema, type MovementPath } from "../../../../../shared/contracts/simulation";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationMovementPaths } from "../../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();
const mapPath = (row: typeof simulationMovementPaths.$inferSelect): MovementPath =>
  MovementPathSchema.parse({ ...row, createdAt: toIso(row.createdAt), updatedAt: toIso(row.updatedAt) });

export class MovementPathRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(path: MovementPath): Promise<MovementPath> {
    const [row] = await this.database.insert(simulationMovementPaths).values({
      id: path.id,
      lifeId: path.lifeId,
      actorId: path.actorId,
      roomId: path.roomId,
      mode: path.mode,
      start: path.start,
      requestedTarget: path.requestedTarget,
      resolvedTarget: path.resolvedTarget,
      points: path.points,
      gridCells: path.gridCells,
      estimatedWorldSeconds: path.estimatedWorldSeconds,
      baseSpeedMetersPerSecond: path.baseSpeedMetersPerSecond,
      status: path.status,
      navigationProjectionHash: path.navigationProjectionHash,
      rulesVersion: path.rulesVersion,
    }).returning();
    if (!row) throw new Error("创建移动路线后没有返回记录");
    return mapPath(row);
  }

  public async findAllInLife(lifeId: string): Promise<MovementPath[]> {
    const rows = await this.database.select().from(simulationMovementPaths)
      .where(eq(simulationMovementPaths.lifeId, lifeId))
      .orderBy(asc(simulationMovementPaths.createdAt), asc(simulationMovementPaths.id));
    return rows.map(mapPath);
  }

  public async saveMany(paths: MovementPath[]): Promise<void> {
    for (const path of paths) {
      await this.database.update(simulationMovementPaths).set({
        status: path.status,
        updatedAt: new Date().toISOString(),
      }).where(eq(simulationMovementPaths.id, path.id));
    }
  }
}
