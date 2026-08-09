import { and, desc, eq } from "drizzle-orm";

import {
  PerceptionSnapshotSchema,
  type PerceptionSnapshot,
} from "../../../../../shared/contracts/perception";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationPerceptionSnapshots } from "../../../../infrastructure/db/schema";

const mapSnapshot = (
  row: typeof simulationPerceptionSnapshots.$inferSelect,
): PerceptionSnapshot => PerceptionSnapshotSchema.parse({
  ...row,
  worldTime: new Date(row.worldTime).toISOString(),
  createdAt: new Date(row.createdAt).toISOString(),
});

export class PerceptionSnapshotRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(snapshot: PerceptionSnapshot): Promise<PerceptionSnapshot> {
    const parsed = PerceptionSnapshotSchema.parse(snapshot);
    const [row] = await this.database.insert(simulationPerceptionSnapshots).values(parsed).returning();
    if (!row) throw new Error("创建感知快照后没有返回记录");
    return mapSnapshot(row);
  }

  public async findById(id: string): Promise<PerceptionSnapshot | null> {
    const [row] = await this.database.select().from(simulationPerceptionSnapshots)
      .where(eq(simulationPerceptionSnapshots.id, id)).limit(1);
    return row ? mapSnapshot(row) : null;
  }

  public async findLatestMatching(actorId: string, deduplicationHash: string): Promise<PerceptionSnapshot | null> {
    const [row] = await this.database.select().from(simulationPerceptionSnapshots)
      .where(and(
        eq(simulationPerceptionSnapshots.actorId, actorId),
        eq(simulationPerceptionSnapshots.deduplicationHash, deduplicationHash),
      ))
      .orderBy(desc(simulationPerceptionSnapshots.worldTime))
      .limit(1);
    return row ? mapSnapshot(row) : null;
  }

  public async findRecentForActor(actorId: string, limit = 20): Promise<PerceptionSnapshot[]> {
    const rows = await this.database.select().from(simulationPerceptionSnapshots)
      .where(eq(simulationPerceptionSnapshots.actorId, actorId))
      .orderBy(desc(simulationPerceptionSnapshots.worldTime))
      .limit(limit);
    return rows.map(mapSnapshot);
  }
}
