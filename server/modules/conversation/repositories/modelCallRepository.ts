import { and, asc, desc, eq, ne } from "drizzle-orm";

import {
  ConversationModelCallSchema,
  type ConversationModelCall,
  type ModelCallStatus,
  type ModelPipeline,
  type ModelUsage,
} from "../../../../shared/contracts/conversation";
import type { DatabaseSession } from "../../../infrastructure/db/client";
import { conversationModelCalls } from "../../../infrastructure/db/schema";

const iso = (value: string) => new Date(value).toISOString();
const mapCall = (row: typeof conversationModelCalls.$inferSelect): ConversationModelCall =>
  ConversationModelCallSchema.parse({
    ...row,
    usage: {
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheCreationTokens: row.cacheCreationTokens,
      evidence: row.usageEvidence,
    },
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    completedAt: row.completedAt ? iso(row.completedAt) : null,
  });

export class ModelCallRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async findByIdempotencyKey(lifeId: string, idempotencyKey: string) {
    const [row] = await this.database.select().from(conversationModelCalls).where(and(
      eq(conversationModelCalls.lifeId, lifeId),
      eq(conversationModelCalls.idempotencyKey, idempotencyKey),
    )).limit(1);
    return row ? mapCall(row) : null;
  }

  public async findById(id: string) {
    const [row] = await this.database.select().from(conversationModelCalls)
      .where(eq(conversationModelCalls.id, id)).limit(1);
    return row ? mapCall(row) : null;
  }

  public async create(input: {
    id: string;
    lifeId: string;
    conversationId: string;
    turnId: string;
    characterId?: string | null;
    pipeline: ModelPipeline;
    provider: string;
    model: string;
    idempotencyKey: string;
    continuityKey: string;
    systemHash: string;
    messagePrefixHash: string;
    requestEnvelopeHash: string;
    firstDiffSource?: string | null;
    status?: ModelCallStatus;
  }): Promise<ConversationModelCall> {
    const existing = await this.findByIdempotencyKey(input.lifeId, input.idempotencyKey);
    if (existing) return existing;
    const [row] = await this.database.insert(conversationModelCalls).values({
      ...input,
      characterId: input.characterId ?? null,
      status: input.status ?? "pending",
      firstDiffSource: input.firstDiffSource ?? null,
      usageEvidence: input.status === "blocked" ? "not_called" : "provider_usage_missing",
    }).returning();
    if (!row) throw new Error("创建模型调用后没有返回记录");
    return mapCall(row);
  }

  public async complete(input: {
    id: string;
    status: Exclude<ModelCallStatus, "pending">;
    responseContent?: string | null;
    responseIntentKey?: string | null;
    usage?: ModelUsage;
    errorCode?: string | null;
  }): Promise<ConversationModelCall> {
    const usage = input.usage ?? {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      evidence: input.status === "blocked" ? "not_called" as const : "provider_usage_missing" as const,
    };
    const [row] = await this.database.update(conversationModelCalls).set({
      status: input.status,
      responseContent: input.responseContent ?? null,
      responseIntentKey: input.responseIntentKey ?? null,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheCreationTokens: usage.cacheCreationTokens,
      usageEvidence: usage.evidence,
      errorCode: input.errorCode ?? null,
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }).where(eq(conversationModelCalls.id, input.id)).returning();
    if (!row) throw new Error("完成模型调用时记录不存在");
    return mapCall(row);
  }

  public async listForConversation(conversationId: string): Promise<ConversationModelCall[]> {
    const rows = await this.database.select().from(conversationModelCalls)
      .where(eq(conversationModelCalls.conversationId, conversationId))
      .orderBy(asc(conversationModelCalls.createdAt), asc(conversationModelCalls.id));
    return rows.map(mapCall);
  }

  public async findPreviousForContinuity(lifeId: string, continuityKey: string, excludingId: string) {
    const [row] = await this.database.select().from(conversationModelCalls).where(and(
      eq(conversationModelCalls.lifeId, lifeId),
      eq(conversationModelCalls.continuityKey, continuityKey),
      ne(conversationModelCalls.id, excludingId),
    )).orderBy(desc(conversationModelCalls.createdAt)).limit(1);
    return row ? mapCall(row) : null;
  }
}
