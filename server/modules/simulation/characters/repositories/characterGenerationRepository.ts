import { and, eq } from "drizzle-orm";

import {
  CharacterGenerationAnchorSchema,
  CharacterGenerationBatchRecordSchema,
  type CharacterGenerationAnchor,
  type CharacterGenerationBatchRecord,
} from "../../../../../shared/contracts/characterGeneration";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import {
  simulationCharacterGenerationAnchors,
  simulationCharacterGenerationBatches,
} from "../../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();

const parseBatch = (
  row: typeof simulationCharacterGenerationBatches.$inferSelect,
): CharacterGenerationBatchRecord => CharacterGenerationBatchRecordSchema.parse({
  ...row,
  createdAt: toIso(row.createdAt),
  updatedAt: toIso(row.updatedAt),
});

const parseAnchor = (
  row: typeof simulationCharacterGenerationAnchors.$inferSelect,
): CharacterGenerationAnchor => CharacterGenerationAnchorSchema.parse({
  characterId: row.characterId,
  speciesKey: row.speciesKey,
  foundationState: row.foundationState,
  firstFacetKey: row.firstFacetKey,
  commandConstraints: row.commandConstraints,
  privateTags: row.privateTags,
  batchId: row.batchId,
  batchIndex: row.batchIndex,
});

export class CharacterGenerationRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async findAnchor(characterId: string): Promise<CharacterGenerationAnchor | null> {
    const [row] = await this.database.select().from(simulationCharacterGenerationAnchors)
      .where(eq(simulationCharacterGenerationAnchors.characterId, characterId)).limit(1);
    return row ? parseAnchor(row) : null;
  }

  public async createActiveGeneralPopulationAnchor(characterId: string): Promise<CharacterGenerationAnchor> {
    const [row] = await this.database.insert(simulationCharacterGenerationAnchors).values({
      characterId,
      speciesKey: "human",
      foundationState: "active",
      firstFacetKey: "appearance.base",
      commandConstraints: { publicRoleKey: "general_population", anchorDomainKeys: [] },
      privateTags: [],
      batchId: null,
      batchIndex: null,
    }).onConflictDoNothing({ target: simulationCharacterGenerationAnchors.characterId }).returning();
    if (row) return parseAnchor(row);
    const existing = await this.findAnchor(characterId);
    if (!existing) throw new Error("创建活跃人物生成锚点后无法读回");
    return existing;
  }

  public async findBatch(lifeId: string, idempotencyKey: string): Promise<CharacterGenerationBatchRecord | null> {
    const [row] = await this.database.select().from(simulationCharacterGenerationBatches).where(and(
      eq(simulationCharacterGenerationBatches.lifeId, lifeId),
      eq(simulationCharacterGenerationBatches.idempotencyKey, idempotencyKey),
    )).limit(1);
    return row ? parseBatch(row) : null;
  }

  public async claimActivation(characterId: string): Promise<{
    anchor: CharacterGenerationAnchor;
    claimed: boolean;
  }> {
    const [row] = await this.database.update(simulationCharacterGenerationAnchors).set({
      foundationState: "active",
      updatedAt: new Date().toISOString(),
    }).where(and(
      eq(simulationCharacterGenerationAnchors.characterId, characterId),
      eq(simulationCharacterGenerationAnchors.foundationState, "draft"),
    )).returning();
    if (row) {
      const anchor = await this.findAnchor(characterId);
      if (!anchor) throw new Error("人物底稿激活后无法读回创建锚点");
      return { anchor, claimed: true };
    }
    const anchor = await this.findAnchor(characterId);
    if (!anchor) throw new Error("人物缺少可激活的创建锚点");
    if (anchor.foundationState !== "active") throw new Error("人物创建锚点处于未知状态");
    return { anchor, claimed: false };
  }
}
