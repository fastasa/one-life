import { and, asc, eq, inArray } from "drizzle-orm";

import {
  CharacterBodyConditionDtoSchema,
  CharacterBodyPartDtoSchema,
  CharacterControlSchema,
  CharacterDecisionTendencyDtoSchema,
  CharacterProfileSchema,
  CharacterSenseSettingsSchema,
  CharacterSkillDtoSchema,
  CharacterSpatialStateSchema,
  type DevelopmentCharacterSnapshot,
  type UpdateCharacterAppearanceRequest,
} from "../../../../../shared/contracts/character";
import { CharacterFacetRecordSchema } from "../../../../../shared/contracts/characterGeneration";
import type { CharacterStoredAppearance } from "../../../../../shared/contracts/observable";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import {
  simulationCharacterBodyConditions,
  simulationCharacterBodyParts,
  simulationCharacterControls,
  simulationCharacterDecisionTendencies,
  simulationCharacterFacets,
  simulationCharacterProfiles,
  simulationCharacterSenses,
  simulationCharacterSkills,
  simulationCharacterSpatialStates,
} from "../../../../infrastructure/db/schema";
import { projectBodyCapabilities, type BodyConditionRecord, type BodyPartRecord } from "../../health/bodyState";

const toIso = (value: string) => new Date(value).toISOString();

export type CharacterStateCreateInput = {
  characterId: string;
  lifeId: string;
  roomId: string;
  controlMode: "player_direct" | "autonomous";
  expressionNotes: string;
  appearance: CharacterStoredAppearance;
  xMeters: number;
  yMeters: number;
  facingDegrees: number;
  occupancyRadiusMeters: number;
  senses: {
    fieldOfViewDegrees: number;
    maxVisionMeters: number;
    visionSensitivity: number;
    hearingSensitivity: number;
    olfactorySensitivity: number;
  };
  skills: Array<{ skillKey: string; level: number; experience: number; talent: "ordinary" | "gifted" | "exceptional" }>;
  tendencies: Array<{ key: string; value: number; confidence: number }>;
  tendencySourceVersion: string;
  bodyParts: BodyPartRecord[];
  bodyConditions: BodyConditionRecord[];
};

export type CharacterStoredState = Omit<DevelopmentCharacterSnapshot, "identity">;

export class CharacterStateRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async create(input: CharacterStateCreateInput): Promise<void> {
    await this.database.insert(simulationCharacterControls).values({
      characterId: input.characterId,
      lifeId: input.lifeId,
      controlMode: input.controlMode,
    });
    await this.database.insert(simulationCharacterProfiles).values({
      characterId: input.characterId,
      expressionNotes: input.expressionNotes,
      appearance: input.appearance,
    }).onConflictDoUpdate({
      target: simulationCharacterProfiles.characterId,
      set: { appearance: input.appearance },
    });
    await this.database.insert(simulationCharacterSpatialStates).values({
      characterId: input.characterId,
      roomId: input.roomId,
      xMeters: input.xMeters,
      yMeters: input.yMeters,
      facingDegrees: input.facingDegrees,
      occupancyRadiusMeters: input.occupancyRadiusMeters,
    });
    await this.database.insert(simulationCharacterSenses).values({
      characterId: input.characterId,
      ...input.senses,
      rulesVersion: 1,
    });
    await this.database.insert(simulationCharacterSkills).values(
      input.skills.map((skill) => ({ characterId: input.characterId, ...skill })),
    ).onConflictDoNothing();
    await this.database.insert(simulationCharacterDecisionTendencies).values(
      input.tendencies.map((tendency) => ({
        characterId: input.characterId,
        tendencyKey: tendency.key,
        value: tendency.value,
        confidence: tendency.confidence,
        sourceVersion: input.tendencySourceVersion,
      })),
    );
    await this.database.insert(simulationCharacterBodyParts).values(
      input.bodyParts.map((part) => ({
        id: part.id,
        characterId: part.characterId,
        definitionKey: part.definitionKey,
        parentPartId: part.parentPartId,
        development: part.development,
        integrity: part.integrity,
        lengthMm: part.lengthMm,
        widthMm: part.widthMm,
        thicknessMm: part.thicknessMm,
        weightGrams: part.weightGrams,
        present: part.present,
        generatedByVersion: part.generatedByVersion,
      })),
    );
    if (input.bodyConditions.length > 0) {
      await this.database.insert(simulationCharacterBodyConditions).values(
        input.bodyConditions.map((condition) => ({
          ...condition,
          startedAt: condition.startedAt,
          resolvedAt: condition.resolvedAt,
        })),
      );
    }
  }

  public async findByCharacterIds(characterIds: string[]): Promise<Map<string, CharacterStoredState>> {
    if (characterIds.length === 0) return new Map();
    // 同一个事务连接不并发发查询；pg 9 将移除这种隐式排队行为。
    const controls = await this.database.select().from(simulationCharacterControls).where(inArray(simulationCharacterControls.characterId, characterIds));
    const profiles = await this.database.select().from(simulationCharacterProfiles).where(inArray(simulationCharacterProfiles.characterId, characterIds));
    const spatialStates = await this.database.select().from(simulationCharacterSpatialStates).where(inArray(simulationCharacterSpatialStates.characterId, characterIds));
    const senses = await this.database.select().from(simulationCharacterSenses).where(inArray(simulationCharacterSenses.characterId, characterIds));
    const skills = await this.database.select().from(simulationCharacterSkills).where(inArray(simulationCharacterSkills.characterId, characterIds)).orderBy(asc(simulationCharacterSkills.skillKey));
    const tendencies = await this.database.select().from(simulationCharacterDecisionTendencies).where(inArray(simulationCharacterDecisionTendencies.characterId, characterIds)).orderBy(asc(simulationCharacterDecisionTendencies.tendencyKey));
    const facets = await this.database.select().from(simulationCharacterFacets).where(inArray(simulationCharacterFacets.characterId, characterIds)).orderBy(asc(simulationCharacterFacets.facetKey));
    const bodyParts = await this.database.select().from(simulationCharacterBodyParts).where(inArray(simulationCharacterBodyParts.characterId, characterIds)).orderBy(asc(simulationCharacterBodyParts.definitionKey));
    const bodyConditions = await this.database.select().from(simulationCharacterBodyConditions).where(inArray(simulationCharacterBodyConditions.characterId, characterIds)).orderBy(asc(simulationCharacterBodyConditions.startedAt));

    const byCharacter = <T extends { characterId: string }>(items: T[], characterId: string) =>
      items.filter((item) => item.characterId === characterId);
    const result = new Map<string, CharacterStoredState>();
    for (const characterId of characterIds) {
      const controlRow = controls.find((row) => row.characterId === characterId);
      const profileRow = profiles.find((row) => row.characterId === characterId);
      const spatialRow = spatialStates.find((row) => row.characterId === characterId);
      const senseRow = senses.find((row) => row.characterId === characterId);
      if (!controlRow || !profileRow || !spatialRow || !senseRow) continue;

      const parsedBodyParts = byCharacter(bodyParts, characterId).map((row) =>
        CharacterBodyPartDtoSchema.parse({ ...row, updatedAt: toIso(row.updatedAt) }),
      );
      const parsedConditions = byCharacter(bodyConditions, characterId).map((row) =>
        CharacterBodyConditionDtoSchema.parse({
          ...row,
          startedAt: toIso(row.startedAt),
          resolvedAt: row.resolvedAt ? toIso(row.resolvedAt) : null,
        }),
      );
      result.set(characterId, {
        control: CharacterControlSchema.parse(controlRow),
        profile: CharacterProfileSchema.parse({
          ...profileRow,
          appearance: profileRow.appearance ?? null,
        }),
        spatial: CharacterSpatialStateSchema.parse(spatialRow),
        senses: CharacterSenseSettingsSchema.parse(senseRow),
        skills: byCharacter(skills, characterId).map((row) => CharacterSkillDtoSchema.parse(row)),
        decisionTendencies: byCharacter(tendencies, characterId).map((row) =>
          CharacterDecisionTendencyDtoSchema.parse({
            characterId: row.characterId,
            key: row.tendencyKey,
            value: row.value,
            confidence: row.confidence,
            sourceVersion: row.sourceVersion,
            updatedAt: toIso(row.updatedAt),
          }),
        ),
        bodyParts: parsedBodyParts,
        bodyConditions: parsedConditions,
        bodyCapabilities: parsedBodyParts.length > 0
          ? projectBodyCapabilities(parsedBodyParts, parsedConditions)
          : [],
        facets: byCharacter(facets, characterId).map((row) => CharacterFacetRecordSchema.parse({
          ...row,
          materializedAtWorldTime: toIso(row.materializedAtWorldTime),
          createdAt: toIso(row.createdAt),
          updatedAt: toIso(row.updatedAt),
        })),
      });
    }
    return result;
  }

  public async updateAppearance(
    characterId: string,
    appearance: UpdateCharacterAppearanceRequest["appearance"],
  ) {
    const [row] = await this.database.update(simulationCharacterProfiles).set({
      appearance: { ...appearance, version: 1 },
      updatedAt: new Date().toISOString(),
    }).where(eq(simulationCharacterProfiles.characterId, characterId)).returning();
    return row ? CharacterProfileSchema.parse({ ...row, appearance: row.appearance ?? null }) : null;
  }

  public async updateExpressionNotes(characterId: string, expressionNotes: string) {
    const [row] = await this.database.update(simulationCharacterProfiles).set({
      expressionNotes,
      updatedAt: new Date().toISOString(),
    }).where(eq(simulationCharacterProfiles.characterId, characterId)).returning();
    return row ? CharacterProfileSchema.parse({ ...row, appearance: row.appearance ?? null }) : null;
  }

  public async materializeSkill(input: {
    characterId: string;
    skillKey: string;
    level: number;
    experience: number;
    talent: "ordinary" | "gifted" | "exceptional";
  }) {
    const [inserted] = await this.database.insert(simulationCharacterSkills)
      .values(input)
      .onConflictDoNothing({
        target: [simulationCharacterSkills.characterId, simulationCharacterSkills.skillKey],
      })
      .returning();
    if (inserted) return { skill: CharacterSkillDtoSchema.parse(inserted), created: true };
    const [existing] = await this.database.select().from(simulationCharacterSkills).where(and(
      eq(simulationCharacterSkills.characterId, input.characterId),
      eq(simulationCharacterSkills.skillKey, input.skillKey),
    )).limit(1);
    if (!existing) throw new Error(`技能 ${input.skillKey} 并发定型后无法读回`);
    return { skill: CharacterSkillDtoSchema.parse(existing), created: false };
  }

  public async findSkill(characterId: string, skillKey: string) {
    const [row] = await this.database.select().from(simulationCharacterSkills).where(and(
      eq(simulationCharacterSkills.characterId, characterId),
      eq(simulationCharacterSkills.skillKey, skillKey),
    )).limit(1);
    return row ? CharacterSkillDtoSchema.parse(row) : null;
  }

}
