import { and, desc, eq, sql } from "drizzle-orm";

import { LifeSummarySchema, type LifeSummary } from "../../../../shared/contracts/life";
import type { DatabaseSession } from "../../../infrastructure/db/client";
import { lifeInstances } from "../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();

const mapLife = (row: typeof lifeInstances.$inferSelect): LifeSummary =>
  LifeSummarySchema.parse({
    id: row.id,
    ownerUserId: row.ownerUserId,
    name: row.name,
    status: row.status,
    protagonistCharacterId: row.protagonistCharacterId,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });

export class LifeRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(input: {
    id: string;
    ownerUserId: string;
    name: string;
  }): Promise<LifeSummary> {
    const [row] = await this.database
      .insert(lifeInstances)
      .values({
        id: input.id,
        ownerUserId: input.ownerUserId,
        name: input.name,
        status: "active",
        protagonistCharacterId: null,
      })
      .returning();
    if (!row) throw new Error("创建人生后没有返回记录");
    return mapLife(row);
  }

  public async setProtagonist(lifeId: string, characterId: string): Promise<LifeSummary> {
    const [row] = await this.database
      .update(lifeInstances)
      .set({ protagonistCharacterId: characterId, updatedAt: sql`now()` })
      .where(eq(lifeInstances.id, lifeId))
      .returning();
    if (!row) throw new Error("设置主角时没有找到人生记录");
    return mapLife(row);
  }

  public async findOwnedById(lifeId: string, ownerUserId: string): Promise<LifeSummary | null> {
    const [row] = await this.database
      .select()
      .from(lifeInstances)
      .where(and(eq(lifeInstances.id, lifeId), eq(lifeInstances.ownerUserId, ownerUserId)))
      .limit(1);
    return row ? mapLife(row) : null;
  }

  public async findAllOwned(ownerUserId: string): Promise<LifeSummary[]> {
    const rows = await this.database
      .select()
      .from(lifeInstances)
      .where(eq(lifeInstances.ownerUserId, ownerUserId))
      .orderBy(desc(lifeInstances.updatedAt), desc(lifeInstances.id));
    return rows.map(mapLife);
  }
}
