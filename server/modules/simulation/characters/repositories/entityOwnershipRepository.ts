import { randomUUID } from "node:crypto";

import { and, asc, eq, isNull } from "drizzle-orm";

import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationEntityOwnershipPeriods } from "../../../../infrastructure/db/schema";

export class EntityOwnershipRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async transfer(input: {
    lifeId: string;
    entityId: string;
    previousOwnerCharacterId: string | null;
    nextOwnerCharacterId: string | null;
    ownershipKind: "owned" | "borrowed";
    occurredAtWorldTime: string;
    eventId: string;
    validatePreviousOwner?: boolean;
  }) {
    const [active] = await this.database.select().from(simulationEntityOwnershipPeriods).where(and(
      eq(simulationEntityOwnershipPeriods.entityId, input.entityId),
      isNull(simulationEntityOwnershipPeriods.endedAtWorldTime),
    )).limit(1);
    if (input.validatePreviousOwner !== false && active && input.previousOwnerCharacterId !== null
      && active.ownerCharacterId !== input.previousOwnerCharacterId) {
      throw new Error("所有权转移声明的前任主人与账本当前主人不一致");
    }
    if (active && active.ownerCharacterId === input.nextOwnerCharacterId && active.ownershipKind === input.ownershipKind) {
      return active;
    }
    if (active) {
      await this.database.update(simulationEntityOwnershipPeriods).set({
        endedAtWorldTime: input.occurredAtWorldTime,
        relinquishedEventId: input.eventId,
        updatedAt: new Date().toISOString(),
      }).where(eq(simulationEntityOwnershipPeriods.id, active.id));
    }
    if (input.nextOwnerCharacterId === null) return null;
    const [created] = await this.database.insert(simulationEntityOwnershipPeriods).values({
      id: randomUUID(),
      lifeId: input.lifeId,
      entityId: input.entityId,
      ownerCharacterId: input.nextOwnerCharacterId,
      ownershipKind: input.ownershipKind,
      startedAtWorldTime: input.occurredAtWorldTime,
      endedAtWorldTime: null,
      acquiredEventId: input.eventId,
      relinquishedEventId: null,
    }).returning();
    if (!created) throw new Error("所有权账本写入后无法读回");
    return created;
  }

  public async listByEntity(entityId: string) {
    return this.database.select().from(simulationEntityOwnershipPeriods)
      .where(eq(simulationEntityOwnershipPeriods.entityId, entityId))
      .orderBy(asc(simulationEntityOwnershipPeriods.startedAtWorldTime), asc(simulationEntityOwnershipPeriods.id));
  }

  public async clearByLife(lifeId: string) {
    await this.database.delete(simulationEntityOwnershipPeriods)
      .where(eq(simulationEntityOwnershipPeriods.lifeId, lifeId));
  }
}
