import { randomUUID } from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";

import {
  ConversationMessageSchema,
  ConversationThreadSchema,
  ConversationTurnSchema,
  type ConversationEntryType,
  type ConversationMessage,
  type ConversationMessageType,
  type ConversationThread,
  type ConversationTurn,
} from "../../../../shared/contracts/conversation";
import type { AppDatabase } from "../../../infrastructure/db/client";
import {
  conversationMessages,
  conversationThreads,
  conversationTurns,
} from "../../../infrastructure/db/schema";

const iso = (value: string) => new Date(value).toISOString();
const mapThread = (row: typeof conversationThreads.$inferSelect): ConversationThread =>
  ConversationThreadSchema.parse({ ...row, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) });
const mapTurn = (row: typeof conversationTurns.$inferSelect): ConversationTurn =>
  ConversationTurnSchema.parse({
    ...row,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    completedAt: row.completedAt ? iso(row.completedAt) : null,
  });
const mapMessage = (row: typeof conversationMessages.$inferSelect): ConversationMessage =>
  ConversationMessageSchema.parse({
    ...row,
    type: row.messageType,
    worldTime: iso(row.worldTime),
    createdAt: iso(row.createdAt),
  });

export type CreateTurnInput = {
  id?: string;
  conversationId: string;
  lifeId: string;
  idempotencyKey: string;
  entryType: ConversationEntryType;
  actorId?: string | null;
  targetCharacterId?: string | null;
  requestContent?: string;
  requestPayload?: Record<string, unknown>;
};

export class ConversationRepository {
  public constructor(private readonly database: AppDatabase) {}

  public async ensureThread(lifeId: string): Promise<ConversationThread> {
    await this.database.insert(conversationThreads).values({
      id: randomUUID(),
      lifeId,
      nextSequence: 1,
    }).onConflictDoNothing({ target: conversationThreads.lifeId });
    const [row] = await this.database.select().from(conversationThreads)
      .where(eq(conversationThreads.lifeId, lifeId)).limit(1);
    if (!row) throw new Error("创建会话后没有返回记录");
    return mapThread(row);
  }

  public async findTurnByIdempotencyKey(lifeId: string, idempotencyKey: string): Promise<ConversationTurn | null> {
    const [row] = await this.database.select().from(conversationTurns).where(and(
      eq(conversationTurns.lifeId, lifeId),
      eq(conversationTurns.idempotencyKey, idempotencyKey),
    )).limit(1);
    return row ? mapTurn(row) : null;
  }

  public async findTurnById(lifeId: string, turnId: string): Promise<ConversationTurn | null> {
    const [row] = await this.database.select().from(conversationTurns).where(and(
      eq(conversationTurns.lifeId, lifeId),
      eq(conversationTurns.id, turnId),
    )).limit(1);
    return row ? mapTurn(row) : null;
  }

  public async createTurn(input: CreateTurnInput): Promise<ConversationTurn> {
    const [row] = await this.database.insert(conversationTurns).values({
      id: input.id ?? randomUUID(),
      conversationId: input.conversationId,
      lifeId: input.lifeId,
      idempotencyKey: input.idempotencyKey,
      entryType: input.entryType,
      actorId: input.actorId ?? null,
      targetCharacterId: input.targetCharacterId ?? null,
      requestContent: input.requestContent ?? "",
      requestPayload: input.requestPayload ?? {},
      status: "processing",
    }).onConflictDoNothing({
      target: [conversationTurns.lifeId, conversationTurns.idempotencyKey],
    }).returning();
    if (row) return mapTurn(row);
    const existing = await this.findTurnByIdempotencyKey(input.lifeId, input.idempotencyKey);
    if (!existing) throw new Error("创建会话回合后没有返回记录");
    return existing;
  }

  public async updateTurn(
    turnId: string,
    changes: Partial<Pick<ConversationTurn,
      "status" | "actionId" | "perceptionSnapshotId" | "modelCallId" | "errorCode" | "completedAt">>,
  ): Promise<ConversationTurn> {
    const [row] = await this.database.update(conversationTurns).set({
      ...changes,
      updatedAt: new Date().toISOString(),
    }).where(eq(conversationTurns.id, turnId)).returning();
    if (!row) throw new Error("更新会话回合时记录不存在");
    return mapTurn(row);
  }

  public async appendMessage(input: {
    conversationId: string;
    turnId?: string | null;
    type: ConversationMessageType;
    content: string;
    sourceRefId?: string | null;
    visibleToCharacterIds?: string[];
    worldTime: string;
    deduplicationKey: string;
  }): Promise<{ message: ConversationMessage; created: boolean }> {
    return this.database.transaction(async (transaction) => {
      await transaction.execute(sql`select id from conversation_threads where id = ${input.conversationId} for update`);
      const [existing] = await transaction.select().from(conversationMessages).where(and(
        eq(conversationMessages.conversationId, input.conversationId),
        eq(conversationMessages.deduplicationKey, input.deduplicationKey),
      )).limit(1);
      if (existing) return { message: mapMessage(existing), created: false };
      const [thread] = await transaction.select().from(conversationThreads)
        .where(eq(conversationThreads.id, input.conversationId)).limit(1);
      if (!thread) throw new Error("追加消息时会话不存在");
      const [row] = await transaction.insert(conversationMessages).values({
        id: randomUUID(),
        conversationId: input.conversationId,
        turnId: input.turnId ?? null,
        messageType: input.type,
        content: input.content,
        sourceRefId: input.sourceRefId ?? null,
        visibleToCharacterIds: [...new Set(input.visibleToCharacterIds ?? [])].sort(),
        sequence: thread.nextSequence,
        worldTime: input.worldTime,
        deduplicationKey: input.deduplicationKey,
      }).returning();
      if (!row) throw new Error("追加会话消息后没有返回记录");
      await transaction.update(conversationThreads).set({
        nextSequence: thread.nextSequence + 1,
        updatedAt: new Date().toISOString(),
      }).where(eq(conversationThreads.id, input.conversationId));
      return { message: mapMessage(row), created: true };
    });
  }

  public async listMessages(conversationId: string): Promise<ConversationMessage[]> {
    const rows = await this.database.select().from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(asc(conversationMessages.sequence));
    return rows.map(mapMessage);
  }

  public async listTurns(conversationId: string): Promise<ConversationTurn[]> {
    const rows = await this.database.select().from(conversationTurns)
      .where(eq(conversationTurns.conversationId, conversationId))
      .orderBy(asc(conversationTurns.createdAt), asc(conversationTurns.id));
    return rows.map(mapTurn);
  }
}
