import type { AppDatabase, DatabaseSession } from "../../../../infrastructure/db/client";
import { CharacterRepository } from "../repositories/characterRepository";
import { CharacterStateRepository } from "../repositories/characterStateRepository";
import { CharacterFacetRepository } from "../repositories/characterFacetRepository";
import { CharacterGenerationRepository } from "../repositories/characterGenerationRepository";
import { isSkillKey } from "../skillCatalog";
import { CHARACTER_GENERATION_COMPONENT_BY_KEY } from "./componentCatalog";
import { selectBasisDomains } from "./domainSelection";
import { generateCharacterSkills } from "./characterFoundationGenerator";
import { OccupationFacetPayloadSchema, publicRoleSkillKeys } from "./occupationCatalog";
import { SeededRandom } from "./seededRandom";

export const SKILL_FACET_GENERATOR_VERSION = "skill-facet-v1.0";

const allowedSkillBasisDomains = new Set([
  "body.body_shape",
  "activity.endurance",
  "activity.strength_training",
  "activity.manual_labor",
  "activity.precision_work",
  "activity.care_work",
  "activity.knowledge_work",
  "activity.violence_exposure",
  "social.formal_work",
  "social.service_work",
  "social.academic",
] as const);

export class SkillFacetMaterializer {
  public constructor(private readonly database: AppDatabase) {}

  public async materialize(input: {
    lifeId: string;
    characterId: string;
    skillKey: string;
    worldTime: string;
    materializedBy: "simulation" | "developer" | "migration" | "authored_anchor";
  }) {
    if (!isSkillKey(input.skillKey)) throw new Error(`未知技能目录键：${input.skillKey}`);
    const character = await new CharacterRepository(this.database).findByIdInLife(input.characterId, input.lifeId);
    if (!character) throw new Error("没有找到需要定型技能的角色");
    const state = (await new CharacterStateRepository(this.database).findByCharacterIds([input.characterId])).get(input.characterId);
    const anchor = await new CharacterGenerationRepository(this.database).findAnchor(input.characterId);
    if (!state?.profile.appearance && !anchor) throw new Error("角色缺少技能定型所需的外貌基础面或创建约束");
    const appearance = state?.profile.appearance ?? null;
    const stateRepository = new CharacterStateRepository(this.database);
    const existing = state?.skills.find((entry) => entry.skillKey === input.skillKey)
      ?? await stateRepository.findSkill(input.characterId, input.skillKey);
    if (existing) return { skill: existing, facet: null, created: false };
    if (character.creationMode !== "random_generated" || !character.generationSeed) {
      throw new Error("非随机生成角色缺少技能事实时必须由作者明确补录，不能自动猜测");
    }
    const occupationFacet = await new CharacterFacetRepository(this.database).find(input.characterId, "occupation.primary");
    const parsedOccupation = OccupationFacetPayloadSchema.safeParse(occupationFacet?.payload);
    const roleRelatedSkillKeys = anchor
      ? publicRoleSkillKeys(anchor.commandConstraints.publicRoleKey)
      : [];
    const generated = generateCharacterSkills(
      appearance,
      character.generationSeed,
      "complete",
      parsedOccupation.success ? parsedOccupation.data.relatedSkillKeys : roleRelatedSkillKeys,
    )
      .find((entry) => entry.skillKey === input.skillKey);
    if (!generated) throw new Error(`技能生成器没有返回 ${input.skillKey}`);
    const componentDefinitions = appearance?.version === 2
      ? appearance.componentInstances.flatMap((instance) => {
          const definition = CHARACTER_GENERATION_COMPONENT_BY_KEY.get(instance.componentKey);
          return definition ? [definition] : [];
        })
      : [];
    const subSeed = `${character.generationSeed}|skill:${input.skillKey}`;
    const appearanceBasisDomainKeys = componentDefinitions.length > 0
      ? selectBasisDomains(componentDefinitions, new SeededRandom(`${SKILL_FACET_GENERATOR_VERSION}|${subSeed}`), {
          allowedDomains: allowedSkillBasisDomains,
          maximumCandidates: 5,
        })
      : [];
    const basisDomainKeys = [...new Set([
      ...appearanceBasisDomainKeys,
      ...(anchor?.commandConstraints.anchorDomainKeys ?? []),
    ])];
    let materializedSkill: Awaited<ReturnType<CharacterStateRepository["materializeSkill"]>>;
    let materializedFacet: Awaited<ReturnType<CharacterFacetRepository["materialize"]>>;
    await this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      materializedSkill = await new CharacterStateRepository(session).materializeSkill({
        characterId: input.characterId,
        ...generated,
      });
      materializedFacet = await new CharacterFacetRepository(session).materialize({
        characterId: input.characterId,
        facetKey: `skill:${input.skillKey}`,
        payload: { ...generated, status: "materialized" },
        generatorVersion: SKILL_FACET_GENERATOR_VERSION,
        subSeed,
        basisComponentKeys: appearance?.version === 2
          ? appearance.componentInstances.map((entry) => entry.componentKey)
          : [],
        basisDomainKeys,
        materializedBy: input.materializedBy,
        materializedAtWorldTime: input.worldTime,
      });
    });
    return {
      skill: materializedSkill!.skill,
      facet: materializedFacet!.record,
      created: materializedSkill!.created || materializedFacet!.created,
    };
  }
}
