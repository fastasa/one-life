import { and, asc, eq, inArray } from "drizzle-orm";

import { RunningActionSchema, type RunningAction } from "../../../../../shared/contracts/simulation";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationRunningActions } from "../../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();
const mapAction = (row: typeof simulationRunningActions.$inferSelect): RunningAction =>
  RunningActionSchema.parse({
    ...row,
    startedAtWorldTime: toIso(row.startedAtWorldTime),
    lastAdvancedAtWorldTime: toIso(row.lastAdvancedAtWorldTime),
    endedAtWorldTime: row.endedAtWorldTime ? toIso(row.endedAtWorldTime) : null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });

export class RunningActionRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(action: RunningAction): Promise<RunningAction> {
    const [row] = await this.database.insert(simulationRunningActions).values({
      id: action.id,
      lifeId: action.lifeId,
      actorId: action.actorId,
      actionKey: action.actionKey,
      idempotencyKey: action.idempotencyKey,
      status: action.status,
      occupiedChannels: action.occupiedChannels,
      progress: action.progress,
      durationWorldSeconds: action.durationWorldSeconds,
      input: action.input,
      pathId: action.pathId,
      startedAtWorldTime: action.startedAtWorldTime,
      lastAdvancedAtWorldTime: action.lastAdvancedAtWorldTime,
      endedAtWorldTime: action.endedAtWorldTime,
      interruptPolicyKey: action.interruptPolicyKey,
      reasonCode: action.reasonCode,
      rulesVersion: action.rulesVersion,
      checkpointVersion: action.checkpointVersion,
    }).returning();
    if (!row) throw new Error("创建运行行动后没有返回记录");
    return mapAction(row);
  }

  public async findByIdempotencyKey(lifeId: string, idempotencyKey: string): Promise<RunningAction | null> {
    const [row] = await this.database.select().from(simulationRunningActions).where(and(
      eq(simulationRunningActions.lifeId, lifeId),
      eq(simulationRunningActions.idempotencyKey, idempotencyKey),
    )).limit(1);
    return row ? mapAction(row) : null;
  }

  public async findAllInLife(lifeId: string): Promise<RunningAction[]> {
    const rows = await this.database.select().from(simulationRunningActions)
      .where(eq(simulationRunningActions.lifeId, lifeId))
      .orderBy(asc(simulationRunningActions.createdAt), asc(simulationRunningActions.id));
    return rows.map(mapAction);
  }

  public async saveMany(actions: RunningAction[]): Promise<void> {
    for (const action of actions) {
      await this.database.update(simulationRunningActions).set({
        status: action.status,
        progress: action.progress,
        lastAdvancedAtWorldTime: action.lastAdvancedAtWorldTime,
        endedAtWorldTime: action.endedAtWorldTime,
        reasonCode: action.reasonCode,
        checkpointVersion: action.checkpointVersion,
        updatedAt: new Date().toISOString(),
      }).where(eq(simulationRunningActions.id, action.id));
    }
  }

  public async findActiveForActors(actorIds: string[]): Promise<RunningAction[]> {
    if (actorIds.length === 0) return [];
    const rows = await this.database.select().from(simulationRunningActions).where(and(
      inArray(simulationRunningActions.actorId, actorIds),
      inArray(simulationRunningActions.status, ["planned", "running"]),
    ));
    return rows.map(mapAction);
  }
}
