import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  CharacterEventRecordSchema,
  characterEventObjectReferences,
  type CharacterEventRecord,
  type CharacterEventSkeleton,
} from "../../../../../shared/contracts/characterEvent";
import {
  WorldEventFactSchema,
  WorldEventRecordSchema,
  type WorldEventFact,
  type WorldEventRecord,
} from "../../../../../shared/contracts/worldEvent";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import {
  simulationWorldEventCharacters,
  simulationWorldEventEntities,
  simulationWorldEventPlaces,
  simulationWorldEventRevisions,
  simulationWorldEvents,
} from "../../../../infrastructure/db/schema";

const toIso = (value: string | Date) => new Date(value).toISOString();

const parseRow = (row: typeof simulationWorldEvents.$inferSelect): WorldEventRecord =>
  WorldEventRecordSchema.parse({
    id: row.id,
    lifeId: row.lifeId,
    sourceKind: row.sourceKind,
    sourceKey: row.sourceKey,
    status: row.status,
    revision: row.revision,
    supersedesEventId: row.supersedesEventId,
    fact: row.fact,
    startedAtWorldTime: toIso(row.startedAtWorldTime),
    endedAtWorldTime: toIso(row.endedAtWorldTime),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });

export const asCharacterEventRecord = (record: WorldEventRecord): CharacterEventRecord | null => {
  if (record.fact.payload.kind !== "generated_character_experience") return null;
  const payload = record.fact.payload;
  const eventKey = record.sourceKey.split(":").slice(1).join(":");
  return CharacterEventRecordSchema.parse({
    id: record.id,
    lifeId: record.lifeId,
    subjectCharacterId: record.fact.actorCharacterId,
    eventKey,
    skeleton: payload.skeleton,
    generatorVersion: payload.generatorVersion,
    subSeed: payload.subSeed,
    signature: payload.signature,
    startedAtWorldTime: record.startedAtWorldTime,
    endedAtWorldTime: record.endedAtWorldTime,
    rulesVersion: payload.rulesVersion,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
};

export const characterEventPeriod = (skeleton: CharacterEventSkeleton) => {
  const aspect = skeleton.predicateSet.aspectKey;
  const halfRangeDays = ["extended_period", "habitual_period", "occasional_period", "gradual_process"].includes(aspect)
    ? 30
    : ["repeated_attempts", "resumed_after_pause", "interrupted", "nearly_completed"].includes(aspect)
      ? 3
      : 0.5;
  const center = new Date(skeleton.occurredAtWorldTime).getTime();
  const halfRange = halfRangeDays * 86_400_000;
  return {
    startedAtWorldTime: new Date(center - halfRange).toISOString(),
    endedAtWorldTime: new Date(center + halfRange).toISOString(),
  };
};

export type WorldEventConnectionCandidate = {
  event: CharacterEventRecord;
  sharedEntityIds: string[];
  characterIds: string[];
  temporalOverlap: boolean;
};

export class WorldEventRepository {
  public constructor(private readonly database: DatabaseSession) {}

  /** 同一人生的读取、写入和衍生投影必须串行化，避免“先查后写”竞态。 */
  public async lockLifeGraph(lifeId: string) {
    await this.database.execute(sql`select pg_advisory_xact_lock(hashtext(${`world-event:${lifeId}`}))`);
  }

  public async findBySource(lifeId: string, sourceKind: WorldEventRecord["sourceKind"], sourceKey: string) {
    const [row] = await this.database.select().from(simulationWorldEvents).where(and(
      eq(simulationWorldEvents.lifeId, lifeId),
      eq(simulationWorldEvents.sourceKind, sourceKind),
      eq(simulationWorldEvents.sourceKey, sourceKey),
    )).limit(1);
    return row ? parseRow(row) : null;
  }

  public async find(subjectCharacterId: string, eventKey: string): Promise<CharacterEventRecord | null> {
    const [row] = await this.database.select().from(simulationWorldEvents).where(and(
      eq(simulationWorldEvents.actorCharacterId, subjectCharacterId),
      eq(simulationWorldEvents.sourceKind, "generated_history"),
      eq(simulationWorldEvents.sourceKey, `${subjectCharacterId}:${eventKey}`),
      eq(simulationWorldEvents.status, "active"),
    )).limit(1);
    return row ? asCharacterEventRecord(parseRow(row)) : null;
  }

  public async findById(id: string): Promise<WorldEventRecord | null> {
    const [row] = await this.database.select().from(simulationWorldEvents)
      .where(eq(simulationWorldEvents.id, id)).limit(1);
    return row ? parseRow(row) : null;
  }

  public async findManyByIds(ids: readonly string[]): Promise<CharacterEventRecord[]> {
    const records = await this.findWorldEventsByIds(ids);
    return records.flatMap((record) => {
      const event = asCharacterEventRecord(record);
      return event ? [event] : [];
    });
  }

  public async findWorldEventsByIds(ids: readonly string[]): Promise<WorldEventRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.database.select().from(simulationWorldEvents)
      .where(inArray(simulationWorldEvents.id, [...new Set(ids)]));
    const byId = new Map(rows.map((row) => [row.id, parseRow(row)]));
    return ids.flatMap((id) => byId.has(id) ? [byId.get(id)!] : []);
  }

  public async listByLife(lifeId: string): Promise<CharacterEventRecord[]> {
    const rows = await this.database.select().from(simulationWorldEvents).where(and(
      eq(simulationWorldEvents.lifeId, lifeId),
      eq(simulationWorldEvents.sourceKind, "generated_history"),
      eq(simulationWorldEvents.status, "active"),
    )).orderBy(asc(simulationWorldEvents.startedAtWorldTime), asc(simulationWorldEvents.id));
    return rows.flatMap((row) => {
      const record = asCharacterEventRecord(parseRow(row));
      return record ? [record] : [];
    });
  }

  public async listWorldEventsByLife(lifeId: string): Promise<WorldEventRecord[]> {
    const rows = await this.database.select().from(simulationWorldEvents).where(and(
      eq(simulationWorldEvents.lifeId, lifeId),
      eq(simulationWorldEvents.status, "active"),
    )).orderBy(asc(simulationWorldEvents.startedAtWorldTime), asc(simulationWorldEvents.id));
    return rows.map(parseRow);
  }

  public async listBySubject(subjectCharacterId: string): Promise<CharacterEventRecord[]> {
    const rows = await this.database.select().from(simulationWorldEvents).where(and(
      eq(simulationWorldEvents.actorCharacterId, subjectCharacterId),
      eq(simulationWorldEvents.sourceKind, "generated_history"),
      eq(simulationWorldEvents.status, "active"),
    )).orderBy(asc(simulationWorldEvents.sourceKey), asc(simulationWorldEvents.id));
    return rows.flatMap((row) => {
      const record = asCharacterEventRecord(parseRow(row));
      return record ? [record] : [];
    });
  }

  private async eventsByLinkIds(eventIds: readonly string[]): Promise<WorldEventRecord[]> {
    const events = await this.findWorldEventsByIds([...new Set(eventIds)]);
    return events.filter((event) => event.status === "active")
      .sort((left, right) => left.startedAtWorldTime.localeCompare(right.startedAtWorldTime) || left.id.localeCompare(right.id));
  }

  public async listWorldEventsByCharacter(characterId: string): Promise<WorldEventRecord[]> {
    const links = await this.database.select({ eventId: simulationWorldEventCharacters.eventId })
      .from(simulationWorldEventCharacters)
      .where(eq(simulationWorldEventCharacters.characterId, characterId));
    return this.eventsByLinkIds(links.map((link) => link.eventId));
  }

  public async listByCharacter(characterId: string): Promise<CharacterEventRecord[]> {
    return (await this.listWorldEventsByCharacter(characterId)).flatMap((record) => {
      const event = asCharacterEventRecord(record);
      return event ? [event] : [];
    });
  }

  public async listByEntity(entityId: string): Promise<WorldEventRecord[]> {
    const links = await this.database.select({ eventId: simulationWorldEventEntities.eventId })
      .from(simulationWorldEventEntities)
      .where(eq(simulationWorldEventEntities.entityId, entityId));
    return this.eventsByLinkIds(links.map((link) => link.eventId));
  }

  public async listByPlace(roomId: string): Promise<WorldEventRecord[]> {
    const links = await this.database.select({ eventId: simulationWorldEventPlaces.eventId })
      .from(simulationWorldEventPlaces)
      .where(eq(simulationWorldEventPlaces.roomId, roomId));
    return this.eventsByLinkIds(links.map((link) => link.eventId));
  }

  public async signatureCounts(lifeId: string): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    for (const event of await this.listByLife(lifeId)) {
      counts.set(event.signature, (counts.get(event.signature) ?? 0) + 1);
    }
    return counts;
  }

  public async entityActionCounts(entityIds: readonly string[]): Promise<Map<string, number>> {
    if (entityIds.length === 0) return new Map();
    const links = await this.database.select().from(simulationWorldEventEntities)
      .where(inArray(simulationWorldEventEntities.entityId, [...new Set(entityIds)]));
    const events = await this.findWorldEventsByIds([...new Set(links.map((link) => link.eventId))]);
    const actionByEvent = new Map(events.filter((event) => event.status === "active")
      .map((event) => [event.id, event.fact.actionKey]));
    const counts = new Map<string, number>();
    for (const link of links) {
      const actionKey = actionByEvent.get(link.eventId);
      if (!actionKey) continue;
      const key = `${link.entityId}|${actionKey}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }

  public async inspectConnections(skeleton: CharacterEventSkeleton): Promise<WorldEventConnectionCandidate[]> {
    const entityIds = characterEventObjectReferences(skeleton)
      .flatMap((object) => object.referenceMode === "entity_instance" && object.entityId ? [object.entityId] : []);
    if (entityIds.length === 0) return [];
    const entityLinks = await this.database.select().from(simulationWorldEventEntities)
      .where(inArray(simulationWorldEventEntities.entityId, [...new Set(entityIds)]));
    const worldEvents = await this.findWorldEventsByIds([...new Set(entityLinks.map((link) => link.eventId))]);
    const events = worldEvents.flatMap((record) => {
      const event = record.status === "active" ? asCharacterEventRecord(record) : null;
      return event ? [event] : [];
    });
    if (events.length === 0) return [];
    const candidatePeriod = characterEventPeriod(skeleton);
    const characterLinks = await this.database.select().from(simulationWorldEventCharacters)
      .where(inArray(simulationWorldEventCharacters.eventId, events.map((event) => event.id)));
    return events.map((event) => ({
      event,
      sharedEntityIds: [...new Set(entityLinks
        .filter((link) => link.eventId === event.id && entityIds.includes(link.entityId))
        .map((link) => link.entityId))],
      characterIds: [...new Set(characterLinks
        .filter((link) => link.eventId === event.id)
        .map((link) => link.characterId))],
      temporalOverlap: event.startedAtWorldTime <= candidatePeriod.endedAtWorldTime
        && event.endedAtWorldTime >= candidatePeriod.startedAtWorldTime,
    }));
  }

  public async commit(input: {
    id: string;
    lifeId: string;
    sourceKind: WorldEventRecord["sourceKind"];
    sourceKey: string;
    fact: WorldEventFact;
    startedAtWorldTime: string;
    endedAtWorldTime: string;
    supersedesEventId?: string | null;
    revisionReason: string;
  }): Promise<{ record: WorldEventRecord; created: boolean }> {
    const fact = WorldEventFactSchema.parse(input.fact);
    const [row] = await this.database.insert(simulationWorldEvents).values({
      id: input.id,
      lifeId: input.lifeId,
      sourceKind: input.sourceKind,
      sourceKey: input.sourceKey,
      status: "active",
      revision: 1,
      supersedesEventId: input.supersedesEventId ?? null,
      actorCharacterId: fact.actorCharacterId,
      actionKey: fact.actionKey,
      summary: fact.summary,
      fact,
      startedAtWorldTime: input.startedAtWorldTime,
      endedAtWorldTime: input.endedAtWorldTime,
    }).onConflictDoNothing({
      target: [simulationWorldEvents.lifeId, simulationWorldEvents.sourceKind, simulationWorldEvents.sourceKey],
    }).returning();
    if (!row) {
      const existing = await this.findBySource(input.lifeId, input.sourceKind, input.sourceKey);
      if (!existing) throw new Error(`世界事件 ${input.sourceKey} 并发提交后无法读回`);
      return { record: existing, created: false };
    }
    const eventId = row.id;
    await this.database.insert(simulationWorldEventCharacters).values(fact.characters.map((link) => ({
      eventId, characterId: link.characterId, eventRole: link.role,
    }))).onConflictDoNothing();
    if (fact.entities.length > 0) await this.database.insert(simulationWorldEventEntities).values(fact.entities.map((link) => ({
      eventId, entityId: link.entityId, eventRole: link.role,
    }))).onConflictDoNothing();
    await this.database.insert(simulationWorldEventPlaces).values(fact.places.map((link) => ({
      eventId, roomId: link.roomId, eventRole: link.role,
    }))).onConflictDoNothing();
    await this.database.insert(simulationWorldEventRevisions).values({
      id: randomUUID(), eventId, revision: 1, operation: "created", fact,
      reason: input.revisionReason, performedBy: fact.provenance.submittedBy,
    });
    return { record: parseRow(row), created: true };
  }

  public async markSuperseded(eventId: string, expectedRevision: number) {
    const [updated] = await this.database.update(simulationWorldEvents).set({
      status: "superseded",
      revision: expectedRevision + 1,
      updatedAt: new Date().toISOString(),
    }).where(and(
      eq(simulationWorldEvents.id, eventId),
      eq(simulationWorldEvents.status, "active"),
      eq(simulationWorldEvents.revision, expectedRevision),
    )).returning();
    return updated ? parseRow(updated) : null;
  }

  public async retract(eventId: string, expectedRevision: number, reason: string, performedBy: "developer" | "migration") {
    const [updated] = await this.database.update(simulationWorldEvents).set({
      status: "retracted",
      revision: expectedRevision + 1,
      updatedAt: new Date().toISOString(),
    }).where(and(
      eq(simulationWorldEvents.id, eventId),
      eq(simulationWorldEvents.status, "active"),
      eq(simulationWorldEvents.revision, expectedRevision),
    )).returning();
    if (!updated) return null;
    await this.database.insert(simulationWorldEventRevisions).values({
      id: randomUUID(), eventId, revision: expectedRevision + 1,
      operation: "retracted", fact: null, reason, performedBy,
    });
    return parseRow(updated);
  }

  public async listRevisions(eventId: string) {
    return this.database.select().from(simulationWorldEventRevisions)
      .where(eq(simulationWorldEventRevisions.eventId, eventId))
      .orderBy(asc(simulationWorldEventRevisions.revision));
  }
}
