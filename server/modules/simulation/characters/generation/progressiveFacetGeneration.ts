import type {
  CharacterFacetDomainSignal,
  CharacterFacetRecord,
  GenerationDomainKey,
  ProgressiveCharacterFacetKey,
} from "../../../../../shared/contracts/characterGeneration";
import { CharacterExperienceFacetPayloadSchema } from "../../../../../shared/contracts/characterEvent";
import {
  PROGRESSIVE_FACET_CATALOG_VERSION,
  PROGRESSIVE_FACET_COMPONENTS,
  SpeechObservableFacetPayloadSchema,
  type ProgressiveFacetComponentDefinition,
} from "./characterFacetCatalog";
import { SeededRandom } from "./seededRandom";

export const PROGRESSIVE_FACET_GENERATOR_VERSION = "speech-observable-v2.0";

export const PROGRESSIVE_SHARED_DOMAIN_KEYS: ReadonlySet<GenerationDomainKey> = new Set([
  "activity.endurance", "activity.strength_training", "activity.manual_labor",
  "activity.precision_work", "activity.care_work", "activity.knowledge_work",
  "activity.violence_exposure", "environment.sun", "environment.smoke",
  "environment.dust", "environment.oil_chemical", "environment.water_salt",
  "environment.heat_cold", "social.formal_work", "social.service_work",
  "social.academic", "social.military", "social.criminal", "social.urban",
  "social.rural", "event.accident", "event.conflict", "event.medical_treatment",
  "event.work_incident", "event.disaster",
]);

export type ProgressiveFacetBasisSource = {
  facetKey: string;
  generatorVersion: string;
  componentKeys: string[];
  domainWeights: CharacterFacetDomainSignal[];
};

const normalizeDomainWeights = (
  entries: readonly { key: GenerationDomainKey; weight: number }[],
): CharacterFacetDomainSignal[] => {
  const scores = new Map<GenerationDomainKey, number>();
  for (const entry of entries) {
    if (!PROGRESSIVE_SHARED_DOMAIN_KEYS.has(entry.key) || !Number.isFinite(entry.weight) || entry.weight <= 0) continue;
    scores.set(entry.key, (scores.get(entry.key) ?? 0) + entry.weight);
  }
  const total = [...scores.values()].reduce((sum, value) => sum + value, 0);
  if (total <= 0) return [];
  return [...scores.entries()]
    .map(([key, value]) => ({ key, weight: value / total }))
    .sort((first, second) => second.weight - first.weight || first.key.localeCompare(second.key));
};

export const createProgressiveFacetBasisSource = (input: {
  facetKey: string;
  generatorVersion: string;
  componentKeys: readonly string[];
  domainWeights: readonly { key: GenerationDomainKey; weight: number }[];
}): ProgressiveFacetBasisSource | null => {
  const domainWeights = normalizeDomainWeights(input.domainWeights);
  if (domainWeights.length === 0) return null;
  return {
    facetKey: input.facetKey,
    generatorVersion: input.generatorVersion,
    componentKeys: [...new Set(input.componentKeys)].sort(),
    domainWeights,
  };
};

export const aggregateProgressiveFacetBasis = (
  sources: readonly ProgressiveFacetBasisSource[],
) => {
  const effectiveSources = sources
    .map((source) => ({ ...source, domainWeights: normalizeDomainWeights(source.domainWeights) }))
    .filter((source) => source.domainWeights.length > 0);
  const scores = new Map<GenerationDomainKey, number>();
  for (const source of effectiveSources) {
    for (const domain of source.domainWeights) {
      scores.set(domain.key, (scores.get(domain.key) ?? 0) + domain.weight / effectiveSources.length);
    }
  }
  return {
    basisFacetKeys: [...new Set(effectiveSources.map((source) => source.facetKey))].sort(),
    basisComponentKeys: [...new Set(effectiveSources.flatMap((source) => source.componentKeys))].sort(),
    domainWeights: [...scores.entries()]
      .map(([key, weight]) => ({ key, weight }))
      .sort((first, second) => second.weight - first.weight || first.key.localeCompare(second.key)),
  };
};

export const scoreProgressiveFacetComponents = (
  facetKey: ProgressiveCharacterFacetKey,
  family: string,
  basisDomainWeights: readonly CharacterFacetDomainSignal[],
) => {
  if (facetKey !== "speech.observable") return [];
  const basisByKey = new Map(basisDomainWeights.map((entry) => [entry.key, entry.weight]));
  return PROGRESSIVE_FACET_COMPONENTS
    .filter((entry) => entry.family === family)
    .map((entry) => {
      const affinity = entry.domains.reduce(
        (sum, domain) => sum + (basisByKey.get(domain.key) ?? 0) * domain.weight,
        0,
      );
      return { value: entry, affinity, weight: entry.baseWeight * (1 + affinity * 10) };
    });
};

const selectedComponent = (definition: ProgressiveFacetComponentDefinition) => ({
  componentKey: definition.key,
  displayName: definition.displayName,
});

export const generateProgressiveCharacterFacet = (input: {
  facetKey: ProgressiveCharacterFacetKey;
  characterSeed: string;
  basisSources: readonly ProgressiveFacetBasisSource[];
}) => {
  if (input.facetKey !== "speech.observable") {
    throw new Error(`人物经历分面 ${input.facetKey} 必须读取真实世界并生成事件骨架，不能使用组件库存`);
  }
  const subSeed = `${input.characterSeed}|speech.observable`;
  const random = new SeededRandom(`${PROGRESSIVE_FACET_GENERATOR_VERSION}|${subSeed}`);
  const basis = aggregateProgressiveFacetBasis(input.basisSources);
  const families = ["voice", "pace", "register", "articulation"] as const;
  const selected = families.map((family) => {
    const candidates = scoreProgressiveFacetComponents(input.facetKey, family, basis.domainWeights);
    if (candidates.length === 0) throw new Error(`言谈分面缺少 ${family} 候选`);
    return random.derive(`component:${family}`).weightedPick(
      candidates.map((candidate) => ({ value: candidate.value, weight: candidate.weight })),
    );
  });
  const byFamily = new Map(selected.map((entry) => [entry.family, entry]));
  const voice = byFamily.get("voice");
  const pace = byFamily.get("pace");
  const register = byFamily.get("register");
  const articulation = byFamily.get("articulation");
  if (!voice || !pace || !register || !articulation) throw new Error("言谈分面组件不完整");
  const domainWeights = normalizeDomainWeights(selected.flatMap((entry) => entry.domains));
  return {
    facetKey: input.facetKey,
    payload: SpeechObservableFacetPayloadSchema.parse({
      componentKeys: selected.map((entry) => entry.key),
      domainWeights,
      generationReceipt: {
        basisFacetKeys: basis.basisFacetKeys,
        basisDomainWeights: basis.domainWeights,
      },
      status: "materialized",
      voice: selectedComponent(voice),
      pace: selectedComponent(pace),
      register: selectedComponent(register),
      articulation: selectedComponent(articulation),
      summaryFacts: [voice.description, pace.description, register.description, articulation.description],
    }),
    subSeed,
    basisComponentKeys: basis.basisComponentKeys,
    basisDomainKeys: basis.domainWeights.map((entry) => entry.key),
  };
};

export const readProgressiveFacetBasisSource = (
  record: CharacterFacetRecord,
): ProgressiveFacetBasisSource | null => {
  const schema = record.facetKey === "speech.observable"
    ? SpeechObservableFacetPayloadSchema
    : record.facetKey === "experience.known_events"
      ? CharacterExperienceFacetPayloadSchema
      : null;
  if (!schema) return null;
  const parsed = schema.safeParse(record.payload);
  if (!parsed.success) return null;
  return createProgressiveFacetBasisSource({
    facetKey: record.facetKey,
    generatorVersion: record.generatorVersion,
    componentKeys: "componentKeys" in parsed.data ? parsed.data.componentKeys : record.basisComponentKeys,
    domainWeights: parsed.data.domainWeights,
  });
};

export const PROGRESSIVE_FACET_GENERATION_METADATA = {
  catalogVersion: PROGRESSIVE_FACET_CATALOG_VERSION,
  generatorVersion: PROGRESSIVE_FACET_GENERATOR_VERSION,
} as const;
