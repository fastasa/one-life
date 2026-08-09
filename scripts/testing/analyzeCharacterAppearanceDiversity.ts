import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { renderCharacterAppearance } from "../../server/modules/simulation/characters/generation/appearanceRenderer";
import {
  CHARACTER_GENERATION_COMPONENT_BY_KEY,
} from "../../server/modules/simulation/characters/generation/componentCatalog";
import { generateCharacterFoundation } from "../../server/modules/simulation/characters/generation/characterFoundationGenerator";

const SAMPLE_COUNT = 1_000;
const outputPath = resolve("var/verification/character-generation/appearance-diversity-1000.json");

const quantile = (sorted: readonly number[], ratio: number) => {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ratio))]!;
};

const round = (value: number, decimals = 4) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const samples = Array.from({ length: SAMPLE_COUNT }, (_, index) => {
  const seed = `appearance-diversity-v1:${String(index + 1).padStart(4, "0")}`;
  const foundation = generateCharacterFoundation({
    creationMode: "random_generated",
    controlMode: "autonomous",
    generationSeed: seed,
    anchorDomainKeys: [],
    forcedComponentKeys: [],
  });
  if (foundation.appearance.version !== 2) throw new Error(`${seed} 没有生成结构化外貌 v2`);
  const componentKeys = foundation.appearance.componentInstances.map((entry) => entry.componentKey).sort();
  const categoriesByFamily = Object.fromEntries(componentKeys.map((componentKey) => {
    const definition = CHARACTER_GENERATION_COMPONENT_BY_KEY.get(componentKey);
    if (!definition) throw new Error(`生成结果引用了未知外貌组件：${componentKey}`);
    return [definition.family, componentKey];
  }));
  return {
    seed,
    name: foundation.name,
    sexAtBirth: foundation.sexAtBirth,
    startingAgeYears: foundation.startingAgeYears,
    componentKeys,
    componentKeySet: new Set(componentKeys),
    categoriesByFamily,
    markerCount: foundation.appearance.markers.length,
    measurements: foundation.appearance.measurements,
    renderedSignature: JSON.stringify(renderCharacterAppearance(foundation.appearance).factsByTier),
  };
});

const currentPair = [
  {
    name: "用户",
    seed: "current-life-recreation:37603cf2-3b54-4949-b76b-e7acfc812bbb:user:2026-08-07:v1",
    sexAtBirth: "female" as const,
    startingAgeYears: 28,
  },
  {
    name: "星依",
    seed: "current-life-recreation:37603cf2-3b54-4949-b76b-e7acfc812bbb:xingyi:2026-08-07:v1",
    sexAtBirth: "female" as const,
    startingAgeYears: 18,
  },
].map((specification) => {
  const foundation = generateCharacterFoundation({
    creationMode: "random_generated",
    controlMode: specification.name === "用户" ? "player_direct" : "autonomous",
    generationSeed: specification.seed,
    name: specification.name,
    sexAtBirth: specification.sexAtBirth,
    startingAgeYears: specification.startingAgeYears,
    anchorDomainKeys: [],
    forcedComponentKeys: [],
  });
  if (foundation.appearance.version !== 2) throw new Error(`${specification.name} 没有结构化外貌 v2`);
  return {
    ...specification,
    componentKeys: foundation.appearance.componentInstances.map((entry) => entry.componentKey).sort(),
    measurements: foundation.appearance.measurements,
  };
});
const currentPairSharedKeys = currentPair[0]!.componentKeys.filter((key) => currentPair[1]!.componentKeys.includes(key));
const currentPairUnionSize = new Set([...currentPair[0]!.componentKeys, ...currentPair[1]!.componentKeys]).size;

const componentSignatures = samples.map((sample) => sample.componentKeys.join("|"));
const familyCounts = new Map<string, Map<string, number>>();
for (const sample of samples) {
  for (const [family, componentKey] of Object.entries(sample.categoriesByFamily)) {
    const counts = familyCounts.get(family) ?? new Map<string, number>();
    counts.set(componentKey, (counts.get(componentKey) ?? 0) + 1);
    familyCounts.set(family, counts);
  }
}

const pairwiseJaccard: number[] = [];
let closestPair: { firstSeed: string; secondSeed: string; similarity: number; sharedComponentKeys: string[] } | null = null;
for (let firstIndex = 0; firstIndex < samples.length; firstIndex += 1) {
  const first = samples[firstIndex]!;
  for (let secondIndex = firstIndex + 1; secondIndex < samples.length; secondIndex += 1) {
    const second = samples[secondIndex]!;
    const shared = first.componentKeys.filter((key) => second.componentKeySet.has(key));
    const unionSize = new Set([...first.componentKeys, ...second.componentKeys]).size;
    const similarity = shared.length / unionSize;
    pairwiseJaccard.push(similarity);
    if (!closestPair || similarity > closestPair.similarity) {
      closestPair = {
        firstSeed: first.seed,
        secondSeed: second.seed,
        similarity,
        sharedComponentKeys: shared,
      };
    }
  }
}
pairwiseJaccard.sort((first, second) => first - second);

const familyDistribution = Object.fromEntries([...familyCounts.entries()]
  .sort(([first], [second]) => first.localeCompare(second))
  .map(([family, counts]) => {
    const options = [...counts.entries()]
      .sort(([, first], [, second]) => second - first)
      .map(([componentKey, count]) => ({ componentKey, count, share: round(count / SAMPLE_COUNT) }));
    return [family, {
      observedOptions: options.length,
      missingShare: round(1 - options.reduce((sum, option) => sum + option.count, 0) / SAMPLE_COUNT),
      largestOptionShare: options[0]?.share ?? 0,
      options,
    }];
  }));

const report = {
  reportVersion: 1,
  sampleCount: SAMPLE_COUNT,
  seeds: "appearance-diversity-v1:0001..1000",
  categoricalDiversity: {
    uniqueComponentSignatures: new Set(componentSignatures).size,
    duplicateComponentSignatureGroups: [...new Map(componentSignatures.map((signature) => [
      signature,
      componentSignatures.filter((candidate) => candidate === signature).length,
    ])).entries()].filter(([, count]) => count > 1).length,
    uniqueRenderedSignatures: new Set(samples.map((sample) => sample.renderedSignature)).size,
  },
  pairwiseComponentJaccard: {
    pairCount: pairwiseJaccard.length,
    mean: round(pairwiseJaccard.reduce((sum, value) => sum + value, 0) / pairwiseJaccard.length),
    median: round(quantile(pairwiseJaccard, 0.5)),
    p95: round(quantile(pairwiseJaccard, 0.95)),
    p99: round(quantile(pairwiseJaccard, 0.99)),
    maximum: round(closestPair?.similarity ?? 0),
    closestPair,
  },
  population: {
    female: samples.filter((sample) => sample.sexAtBirth === "female").length,
    male: samples.filter((sample) => sample.sexAtBirth === "male").length,
    uniqueNames: new Set(samples.map((sample) => sample.name)).size,
    ageMinimum: Math.min(...samples.map((sample) => sample.startingAgeYears)),
    ageMaximum: Math.max(...samples.map((sample) => sample.startingAgeYears)),
    noMarker: samples.filter((sample) => sample.markerCount === 0).length,
    oneMarker: samples.filter((sample) => sample.markerCount === 1).length,
    twoMarkers: samples.filter((sample) => sample.markerCount === 2).length,
  },
  measurementRanges: {
    heightCentimeters: {
      minimum: Math.min(...samples.map((sample) => sample.measurements.heightCentimeters)),
      maximum: Math.max(...samples.map((sample) => sample.measurements.heightCentimeters)),
    },
    weightKilograms: {
      minimum: Math.min(...samples.map((sample) => sample.measurements.weightKilograms)),
      maximum: Math.max(...samples.map((sample) => sample.measurements.weightKilograms)),
    },
  },
  currentPair: {
    characters: currentPair,
    sharedComponentKeys: currentPairSharedKeys,
    componentJaccard: round(currentPairSharedKeys.length / currentPairUnionSize),
  },
  familyDistribution,
};

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ outputPath, ...report }));
