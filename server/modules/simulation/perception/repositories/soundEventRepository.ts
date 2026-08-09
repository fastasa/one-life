import { and, asc, eq, gte, lte } from "drizzle-orm";

import { SoundEventSchema, type SoundEvent } from "../../../../../shared/contracts/perception";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationSoundEvents } from "../../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();

const mapSound = (row: typeof simulationSoundEvents.$inferSelect): SoundEvent => SoundEventSchema.parse({
  ...row,
  startedAtWorldTime: toIso(row.startedAtWorldTime),
  createdAt: toIso(row.createdAt),
  updatedAt: toIso(row.updatedAt),
});

export class SoundEventRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(sound: SoundEvent): Promise<SoundEvent> {
    const parsed = SoundEventSchema.parse(sound);
    const [row] = await this.database.insert(simulationSoundEvents).values(parsed).returning();
    if (!row) throw new Error("创建声音事件后没有返回记录");
    return mapSound(row);
  }

  public async findById(id: string): Promise<SoundEvent | null> {
    const [row] = await this.database.select().from(simulationSoundEvents)
      .where(eq(simulationSoundEvents.id, id)).limit(1);
    return row ? mapSound(row) : null;
  }

  public async findActiveInRoom(lifeId: string, roomId: string, worldTime: string): Promise<SoundEvent[]> {
    const rows = await this.database.select().from(simulationSoundEvents)
      .where(and(
        eq(simulationSoundEvents.lifeId, lifeId),
        eq(simulationSoundEvents.roomId, roomId),
        lte(simulationSoundEvents.startedAtWorldTime, worldTime),
        gte(simulationSoundEvents.startedAtWorldTime, new Date(new Date(worldTime).getTime() - 300_000).toISOString()),
      ))
      .orderBy(asc(simulationSoundEvents.startedAtWorldTime));
    const atMilliseconds = new Date(worldTime).getTime();
    return rows.map(mapSound).filter((sound) =>
      atMilliseconds <= new Date(sound.startedAtWorldTime).getTime() + sound.durationWorldSeconds * 1_000,
    );
  }

  public async truncateDuration(id: string, durationWorldSeconds: number): Promise<void> {
    await this.database.update(simulationSoundEvents)
      .set({ durationWorldSeconds: Math.max(0.001, durationWorldSeconds), updatedAt: new Date().toISOString() })
      .where(eq(simulationSoundEvents.id, id));
  }
}
