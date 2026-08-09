import {
  GenerateCharactersBatchSpecificationSchema,
  type CharacterCovertRoleKey,
  type CharacterPublicRoleKey,
  type GenerateCharactersBatchSpecification,
  type GenerationDomainKey,
} from "../../../../../shared/contracts/characterGeneration";
import type { CharacterObservableAppearanceV2 } from "../../../../../shared/contracts/observable";
import { generateCharacterAppearance, CHARACTER_APPEARANCE_GENERATOR_VERSION } from "./appearanceGenerator";
import { deriveBirthAtFromStartingAge } from "./characterAge";
import {
  generateProgressiveCharacterFacet,
  createProgressiveFacetBasisSource,
  PROGRESSIVE_FACET_GENERATOR_VERSION,
} from "./progressiveFacetGeneration";
import { SeededRandom, stableUuidFromSeed } from "./seededRandom";

export const CHARACTER_DRAFT_GENERATOR_VERSION = "character-draft-v1.1";

const PUBLIC_ROLE_DOMAINS: Readonly<Record<CharacterPublicRoleKey, readonly GenerationDomainKey[]>> = {
  general_population: [],
  craftsperson: ["activity.manual_labor", "activity.precision_work"],
  builder: ["activity.manual_labor", "activity.strength_training", "activity.endurance"],
  laborer: ["activity.manual_labor", "activity.endurance"],
  guard: ["social.military", "activity.violence_exposure", "activity.endurance"],
  healer: ["activity.care_work", "event.medical_treatment", "activity.knowledge_work"],
  scholar: ["activity.knowledge_work", "social.academic", "social.formal_work"],
  merchant: ["social.service_work", "social.urban", "social.formal_work"],
};

const surnames = ["陈", "林", "沈", "许", "周", "顾", "苏", "叶", "陆", "白", "唐", "夏", "江", "宋", "季", "韩"] as const;
const givenCharacters = ["清", "和", "宁", "川", "知", "遥", "予", "安", "言", "秋", "望", "舒", "景", "澄", "若", "岚", "时", "雨", "弦", "月", "嘉", "树", "南", "絮", "昭", "临", "砚", "青", "冬", "禾"] as const;

const generatedName = (random: SeededRandom) => {
  const first = random.pick(givenCharacters);
  let second = random.pick(givenCharacters);
  if (second === first) second = random.pick(givenCharacters);
  return `${random.pick(surnames)}${first}${second}`;
};

const shuffledIndices = (count: number, random: SeededRandom) => {
  const values = Array.from({ length: count }, (_, index) => index);
  for (let index = values.length - 1; index > 0; index -= 1) {
    const other = random.integer(0, index);
    [values[index], values[other]] = [values[other]!, values[index]!];
  }
  return values;
};

const specialAssignments = (specification: GenerateCharactersBatchSpecification) => {
  const assignments = new Map<number, {
    covertRoleKey: CharacterCovertRoleKey;
    publicRoleKey?: CharacterPublicRoleKey;
    anchorDomainKeys: GenerationDomainKey[];
  }>();
  const indices = shuffledIndices(specification.count, new SeededRandom(`${specification.batchSeed}|special-groups`));
  let cursor = 0;
  for (const group of specification.specialGroups) {
    for (let index = 0; index < group.count; index += 1) {
      const batchIndex = indices[cursor];
      if (batchIndex === undefined) throw new Error("特殊人物分配超出批次数量");
      cursor += 1;
      assignments.set(batchIndex, {
        covertRoleKey: group.covertRoleKey,
        ...(group.publicRoleKey ? { publicRoleKey: group.publicRoleKey } : {}),
        anchorDomainKeys: group.anchorDomainKeys,
      });
    }
  }
  return assignments;
};

export type GeneratedCharacterDraft = {
  id: string;
  generationSeed: string;
  name: string;
  sexAtBirth: "female" | "male";
  startingAgeYears: number;
  birthAt: string;
  firstFacetKey: GenerateCharactersBatchSpecification["firstFacetKey"];
  publicRoleKey: CharacterPublicRoleKey;
  anchorDomainKeys: GenerationDomainKey[];
  privateTags: CharacterCovertRoleKey[];
  appearance: CharacterObservableAppearanceV2 | null;
  facet: {
    payload: Record<string, unknown>;
    generatorVersion: string;
    subSeed: string;
    basisComponentKeys: string[];
    basisDomainKeys: GenerationDomainKey[];
  } | null;
};

export const generateCharacterBatchDrafts = (rawInput: {
  lifeId: string;
  worldTime: string;
  specification: GenerateCharactersBatchSpecification;
}): GeneratedCharacterDraft[] => {
  const specification = GenerateCharactersBatchSpecificationSchema.parse(rawInput.specification);
  const assignments = specialAssignments(specification);
  return Array.from({ length: specification.count }, (_, batchIndex) => {
    const generationSeed = `${specification.batchSeed}|character:${batchIndex}`;
    const random = new SeededRandom(`${CHARACTER_DRAFT_GENERATOR_VERSION}|${generationSeed}`);
    const special = assignments.get(batchIndex);
    const publicRoleKey = special?.publicRoleKey ?? specification.publicRoleKey;
    const anchorDomainKeys = [...new Set([
      ...PUBLIC_ROLE_DOMAINS[publicRoleKey],
      ...specification.anchorDomainKeys,
      ...(special?.anchorDomainKeys ?? []),
    ])];
    const sexAtBirth = random.chance(0.5) ? "female" as const : "male" as const;
    const startingAgeYears = random.integer(
      specification.ageRange.minimumYears,
      specification.ageRange.maximumYears,
    );
    const name = generatedName(random);
    const id = stableUuidFromSeed(`${rawInput.lifeId}|${specification.idempotencyKey}|${batchIndex}`);
    const appearance = specification.firstFacetKey === "appearance.base"
      ? generateCharacterAppearance({
          seed: `${generationSeed}|appearance`,
          sexAtBirth,
          ageYears: startingAgeYears,
          anchorDomainKeys,
        })
      : null;
    const creationSource = createProgressiveFacetBasisSource({
      facetKey: "creation.command",
      generatorVersion: CHARACTER_DRAFT_GENERATOR_VERSION,
      componentKeys: [],
      domainWeights: anchorDomainKeys.map((key) => ({ key, weight: 1 })),
    });
    const progressive = specification.firstFacetKey === "speech.observable"
      ? generateProgressiveCharacterFacet({
          facetKey: specification.firstFacetKey,
          characterSeed: generationSeed,
          basisSources: creationSource ? [creationSource] : [],
        })
      : null;
    return {
      id,
      generationSeed,
      name,
      sexAtBirth,
      startingAgeYears,
      birthAt: deriveBirthAtFromStartingAge(rawInput.worldTime, startingAgeYears),
      firstFacetKey: specification.firstFacetKey,
      publicRoleKey,
      anchorDomainKeys,
      privateTags: special ? [special.covertRoleKey] : [],
      appearance,
      facet: appearance ? {
        payload: {
          componentKeys: appearance.componentInstances.map((entry) => entry.componentKey),
          markerIds: appearance.markers.map((entry) => entry.markerId),
        },
        generatorVersion: `${CHARACTER_DRAFT_GENERATOR_VERSION}+${CHARACTER_APPEARANCE_GENERATOR_VERSION}`,
        subSeed: `${generationSeed}|appearance.base`,
        basisComponentKeys: [],
        basisDomainKeys: [],
      } : specification.firstFacetKey === "speech.observable" ? {
        payload: progressive!.payload,
        generatorVersion: PROGRESSIVE_FACET_GENERATOR_VERSION,
        subSeed: progressive!.subSeed,
        basisComponentKeys: progressive!.basisComponentKeys,
        basisDomainKeys: progressive!.basisDomainKeys,
      } : null,
    };
  });
};

export const publicRoleDomainKeys = (roleKey: CharacterPublicRoleKey): readonly GenerationDomainKey[] =>
  PUBLIC_ROLE_DOMAINS[roleKey];
