import { and, asc, eq, or } from "drizzle-orm";

import type { DatabaseSession } from "../../../../infrastructure/db/client";
import {
  simulationCharacterRelationshipEvidence,
  simulationCharacterRelationships,
} from "../../../../infrastructure/db/schema";
import { stableUuidFromSeed } from "../generation/seededRandom";

export type CharacterRelationshipEvidenceKind =
  | "possible_shared_activity"
  | "shared_possession_history"
  | "established_shared_event"
  | "ownership_transfer";

const normalizePair = (firstCharacterId: string, secondCharacterId: string) =>
  firstCharacterId.localeCompare(secondCharacterId) < 0
    ? [firstCharacterId, secondCharacterId] as const
    : [secondCharacterId, firstCharacterId] as const;

const normalizeEvents = (firstEventId: string, secondEventId: string) =>
  firstEventId.localeCompare(secondEventId) <= 0
    ? [firstEventId, secondEventId] as const
    : [secondEventId, firstEventId] as const;

export class CharacterRelationshipEvidenceRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async remember(input: {
    lifeId: string;
    firstCharacterId: string;
    secondCharacterId: string;
    evidenceKind: CharacterRelationshipEvidenceKind;
    certainty: "possible" | "established";
    strength: number;
    firstEventId: string;
    secondEventId: string;
  }) {
    if (input.firstCharacterId === input.secondCharacterId) return null;
    const [leftCharacterId, rightCharacterId] = normalizePair(input.firstCharacterId, input.secondCharacterId);
    const [sourceEventId, relatedEventId] = normalizeEvents(input.firstEventId, input.secondEventId);
    const id = stableUuidFromSeed([
      input.lifeId,
      leftCharacterId,
      rightCharacterId,
      input.evidenceKind,
      sourceEventId,
      relatedEventId,
    ].join("|"));
    const [row] = await this.database.insert(simulationCharacterRelationshipEvidence).values({
      id,
      lifeId: input.lifeId,
      leftCharacterId,
      rightCharacterId,
      evidenceKind: input.evidenceKind,
      certainty: input.certainty,
      strength: input.strength,
      sourceEventId,
      relatedEventId,
    }).onConflictDoUpdate({
      target: [
        simulationCharacterRelationshipEvidence.leftCharacterId,
        simulationCharacterRelationshipEvidence.rightCharacterId,
        simulationCharacterRelationshipEvidence.evidenceKind,
        simulationCharacterRelationshipEvidence.sourceEventId,
        simulationCharacterRelationshipEvidence.relatedEventId,
      ],
      set: {
        strength: input.strength,
        certainty: input.certainty,
        updatedAt: new Date().toISOString(),
      },
    }).returning();
    await this.refreshPair(input.lifeId, leftCharacterId, rightCharacterId);
    return row ?? null;
  }

  public async refreshPair(lifeId: string, leftCharacterId: string, rightCharacterId: string) {
    const evidence = await this.database.select().from(simulationCharacterRelationshipEvidence).where(and(
      eq(simulationCharacterRelationshipEvidence.leftCharacterId, leftCharacterId),
      eq(simulationCharacterRelationshipEvidence.rightCharacterId, rightCharacterId),
    ));
    if (evidence.length === 0) {
      await this.database.delete(simulationCharacterRelationships).where(and(
        eq(simulationCharacterRelationships.leftCharacterId, leftCharacterId),
        eq(simulationCharacterRelationships.rightCharacterId, rightCharacterId),
      ));
      return null;
    }
    const established = evidence.filter((item) => item.certainty === "established");
    const status = established.length > 0 ? "established" as const : "possible" as const;
    const strength = Math.min(100, evidence.reduce((sum, item) => sum + item.strength, 0));
    const familiarity = Math.min(100, Math.round(
      established.reduce((sum, item) => sum + item.strength * 0.8, 0)
      + evidence.filter((item) => item.certainty === "possible")
        .reduce((sum, item) => sum + item.strength * 0.3, 0),
    ));
    const evidenceKinds = [...new Set(evidence.map((item) => item.evidenceKind))].sort();
    const [relationship] = await this.database.insert(simulationCharacterRelationships).values({
      lifeId, leftCharacterId, rightCharacterId, status, strength, familiarity,
      evidenceKinds, evidenceCount: evidence.length,
    }).onConflictDoUpdate({
      target: [simulationCharacterRelationships.leftCharacterId, simulationCharacterRelationships.rightCharacterId],
      set: { status, strength, familiarity, evidenceKinds, evidenceCount: evidence.length, updatedAt: new Date().toISOString() },
    }).returning();
    return relationship ?? null;
  }

  public async listForCharacter(characterId: string) {
    return this.database.select().from(simulationCharacterRelationshipEvidence).where(or(
      eq(simulationCharacterRelationshipEvidence.leftCharacterId, characterId),
      eq(simulationCharacterRelationshipEvidence.rightCharacterId, characterId),
    )).orderBy(asc(simulationCharacterRelationshipEvidence.createdAt));
  }

  public async listRelationshipsForCharacter(characterId: string) {
    return this.database.select().from(simulationCharacterRelationships).where(or(
      eq(simulationCharacterRelationships.leftCharacterId, characterId),
      eq(simulationCharacterRelationships.rightCharacterId, characterId),
    )).orderBy(asc(simulationCharacterRelationships.createdAt));
  }
}
