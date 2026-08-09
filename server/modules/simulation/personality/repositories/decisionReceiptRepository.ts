import { and, asc, eq } from "drizzle-orm";

import { DecisionReceiptSchema, type DecisionReceipt } from "../../../../../shared/contracts/personality";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { conversationTurns, simulationDecisionReceipts } from "../../../../infrastructure/db/schema";

const mapReceipt = (row: typeof simulationDecisionReceipts.$inferSelect): DecisionReceipt =>
  DecisionReceiptSchema.parse(row);

export class DecisionReceiptRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(receipt: DecisionReceipt): Promise<DecisionReceipt> {
    const [row] = await this.database.insert(simulationDecisionReceipts).values(receipt)
      .onConflictDoNothing({
        target: [simulationDecisionReceipts.turnId, simulationDecisionReceipts.decisionKey],
      }).returning();
    if (row) return mapReceipt(row);
    const [existing] = await this.database.select().from(simulationDecisionReceipts)
      .where(and(
        eq(simulationDecisionReceipts.turnId, receipt.turnId),
        eq(simulationDecisionReceipts.decisionKey, receipt.decisionKey),
      )).limit(1);
    if (!existing) throw new Error("决策回执冲突后没有找到原记录");
    return mapReceipt(existing);
  }

  public async listForConversation(conversationId: string): Promise<DecisionReceipt[]> {
    const rows = await this.database.select({ receipt: simulationDecisionReceipts })
      .from(simulationDecisionReceipts)
      .innerJoin(conversationTurns, eq(conversationTurns.id, simulationDecisionReceipts.turnId))
      .where(eq(conversationTurns.conversationId, conversationId))
      .orderBy(asc(simulationDecisionReceipts.createdAt), asc(simulationDecisionReceipts.id));
    return rows.map(({ receipt }) => mapReceipt(receipt));
  }
}
