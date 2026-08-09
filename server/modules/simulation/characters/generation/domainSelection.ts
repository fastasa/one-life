import type { GenerationDomainKey } from "../../../../../shared/contracts/characterGeneration";
import type { CharacterGenerationComponentDefinition } from "./componentCatalog";
import { SeededRandom } from "./seededRandom";

export type ScoredGenerationDomain = { key: GenerationDomainKey; score: number };

export const scoreGenerationDomains = (
  components: readonly CharacterGenerationComponentDefinition[],
  allowedDomains?: ReadonlySet<GenerationDomainKey>,
): ScoredGenerationDomain[] => {
  const scores = new Map<GenerationDomainKey, number>();
  for (const component of components) {
    for (const domain of component.domains) {
      if (allowedDomains && !allowedDomains.has(domain.key)) continue;
      scores.set(domain.key, (scores.get(domain.key) ?? 0) + domain.weight);
    }
  }
  return [...scores.entries()]
    .map(([key, score]) => ({ key, score }))
    .sort((first, second) => second.score - first.score || first.key.localeCompare(second.key));
};

export const selectBasisDomains = (
  components: readonly CharacterGenerationComponentDefinition[],
  random: SeededRandom,
  options: { allowedDomains?: ReadonlySet<GenerationDomainKey>; maximumCandidates?: number } = {},
): GenerationDomainKey[] => {
  const candidates = scoreGenerationDomains(components, options.allowedDomains)
    .slice(0, options.maximumCandidates ?? 5);
  if (candidates.length === 0) throw new Error("目标分面没有可消费的生成领域");

  const selectionCount = candidates.length >= 2 && random.chance(0.3) ? 2 : 1;
  const remaining = [...candidates];
  const selected: GenerationDomainKey[] = [];
  for (let index = 0; index < selectionCount; index += 1) {
    const chosen = random.weightedPick(remaining.map((entry) => ({ value: entry, weight: entry.score })));
    selected.push(chosen.key);
    remaining.splice(remaining.indexOf(chosen), 1);
  }
  return selected;
};
