import { and, eq } from "drizzle-orm";

import {
  ObservedCharacterIdentitySchema,
  type ObservedCharacterIdentity,
} from "../../../../../shared/contracts/perception";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationCharacterObservationMemories } from "../../../../infrastructure/db/schema";

export type CharacterObservationMemory = {
  observerCharacterId: string;
  targetCharacterId: string;
  observedCharacterIdentity: ObservedCharacterIdentity;
  recognizedAtWorldTime: string;
  rulesVersion: number;
};

const parseRow = (
  row: typeof simulationCharacterObservationMemories.$inferSelect,
): CharacterObservationMemory => ({
  observerCharacterId: row.observerCharacterId,
  targetCharacterId: row.targetCharacterId,
  observedCharacterIdentity: ObservedCharacterIdentitySchema.parse({
    sex: row.observedSex,
    apparentAgeRange: {
      minimumYears: row.apparentAgeMinimumYears,
      maximumYears: row.apparentAgeMaximumYears,
    },
  }),
  recognizedAtWorldTime: new Date(row.recognizedAtWorldTime).toISOString(),
  rulesVersion: row.rulesVersion,
});

export class CharacterObservationMemoryRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async find(observerCharacterId: string, targetCharacterId: string): Promise<CharacterObservationMemory | null> {
    const [row] = await this.database
      .select()
      .from(simulationCharacterObservationMemories)
      .where(and(
        eq(simulationCharacterObservationMemories.observerCharacterId, observerCharacterId),
        eq(simulationCharacterObservationMemories.targetCharacterId, targetCharacterId),
      ))
      .limit(1);
    return row ? parseRow(row) : null;
  }

  /** 并发首次辨认只允许一份观察记忆胜出；后续远距读取同一份正式记忆。 */
  public async recognize(input: CharacterObservationMemory): Promise<CharacterObservationMemory> {
    const identity = ObservedCharacterIdentitySchema.parse(input.observedCharacterIdentity);
    const [inserted] = await this.database
      .insert(simulationCharacterObservationMemories)
      .values({
        observerCharacterId: input.observerCharacterId,
        targetCharacterId: input.targetCharacterId,
        observedSex: identity.sex,
        apparentAgeMinimumYears: identity.apparentAgeRange.minimumYears,
        apparentAgeMaximumYears: identity.apparentAgeRange.maximumYears,
        recognizedAtWorldTime: input.recognizedAtWorldTime,
        rulesVersion: input.rulesVersion,
      })
      .onConflictDoNothing({
        target: [
          simulationCharacterObservationMemories.observerCharacterId,
          simulationCharacterObservationMemories.targetCharacterId,
        ],
      })
      .returning();
    if (inserted) return parseRow(inserted);
    const existing = await this.find(input.observerCharacterId, input.targetCharacterId);
    if (!existing) throw new Error("人物观察记忆并发提交后无法读回");
    return existing;
  }
}
