import { eq } from "drizzle-orm";

import {
  WorldClockSkeletonSchema,
  type WorldClockSkeleton,
} from "../../../../../shared/contracts/simulation";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationWorldClocks } from "../../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();

const mapClock = (row: typeof simulationWorldClocks.$inferSelect): WorldClockSkeleton =>
  WorldClockSkeletonSchema.parse({
    lifeId: row.lifeId,
    worldTime: toIso(row.worldTime),
    selectedTimeScale: row.selectedRatePermille / 1000,
    autoPauseDuringInteraction: row.autoPauseDuringInteraction,
    automaticPauseReasons: row.automaticPauseReasons,
    effectiveTimeScale:
      row.autoPauseDuringInteraction && row.automaticPauseReasons.length > 0
        ? 0
        : row.selectedRatePermille / 1000,
    fixedStepMilliseconds: row.fixedStepMilliseconds,
    rulesVersion: row.rulesVersion,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });

export class WorldClockRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(lifeId: string, worldTime: string): Promise<WorldClockSkeleton> {
    const [row] = await this.database
      .insert(simulationWorldClocks)
      .values({
        lifeId,
        worldTime,
        selectedRatePermille: 1000,
        autoPauseDuringInteraction: false,
        automaticPauseReasons: [],
        fixedStepMilliseconds: 100,
        rulesVersion: 1,
      })
      .returning();
    if (!row) throw new Error("创建世界时钟后没有返回记录");
    return mapClock(row);
  }

  public async findByLifeId(lifeId: string): Promise<WorldClockSkeleton | null> {
    const [row] = await this.database
      .select()
      .from(simulationWorldClocks)
      .where(eq(simulationWorldClocks.lifeId, lifeId))
      .limit(1);
    return row ? mapClock(row) : null;
  }

  public async save(input: Pick<WorldClockSkeleton, "lifeId" | "worldTime" | "selectedTimeScale" | "autoPauseDuringInteraction" | "automaticPauseReasons">): Promise<WorldClockSkeleton> {
    const [row] = await this.database
      .update(simulationWorldClocks)
      .set({
        worldTime: input.worldTime,
        selectedRatePermille: Math.round(input.selectedTimeScale * 1000),
        autoPauseDuringInteraction: input.autoPauseDuringInteraction,
        automaticPauseReasons: [...input.automaticPauseReasons].sort(),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(simulationWorldClocks.lifeId, input.lifeId))
      .returning();
    if (!row) throw new Error(`世界时钟 ${input.lifeId} 不存在`);
    return mapClock(row);
  }
}
