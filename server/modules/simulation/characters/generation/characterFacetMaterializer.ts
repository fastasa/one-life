import type { DatabaseSession } from "../../../../infrastructure/db/client";
import type { CharacterObservableAppearanceV2 } from "../../../../../shared/contracts/observable";
import {
  ProgressiveCharacterFacetKeySchema,
  type ProgressiveCharacterFacetKey,
} from "../../../../../shared/contracts/characterGeneration";
import { CharacterRepository } from "../repositories/characterRepository";
import { CharacterStateRepository } from "../repositories/characterStateRepository";
import { CharacterFacetRepository } from "../repositories/characterFacetRepository";
import { CharacterGenerationRepository } from "../repositories/characterGenerationRepository";
import {
  CHARACTER_GENERATION_COMPONENT_BY_KEY,
  type CharacterGenerationComponentDefinition,
} from "./componentCatalog";
import { selectBasisDomains } from "./domainSelection";
import {
  MARKER_ORIGIN_CAUSES,
  MarkerOriginFacetPayloadSchema,
  type MarkerOriginCauseDefinition,
} from "./markerOriginCatalog";
import { SeededRandom } from "./seededRandom";
import {
  generateOccupationFacet,
  generatePublicRoleOccupationFacet,
  OCCUPATION_GENERATOR_VERSION,
  OccupationFacetPayloadSchema,
} from "./occupationCatalog";
import {
  createProgressiveFacetBasisSource,
  generateProgressiveCharacterFacet,
  PROGRESSIVE_FACET_GENERATOR_VERSION,
  readProgressiveFacetBasisSource,
  type ProgressiveFacetBasisSource,
} from "./progressiveFacetGeneration";

export const MARKER_ORIGIN_GENERATOR_VERSION = "marker-origin-v1.0";

const allowedBasisDomains = new Set([
  "body.injury_sharp",
  "body.injury_abrasion",
  "body.burn_mark",
  "activity.manual_labor",
  "activity.violence_exposure",
  "environment.oil_chemical",
  "environment.heat_cold",
  "social.military",
  "social.criminal",
] as const);

const causeWeight = (
  cause: MarkerOriginCauseDefinition,
  basisDomains: readonly string[],
  marker: { markerType: string; count: number; geometry: { spacingMm?: number | undefined }; appearance: { texture: string } },
) => {
  let weight = cause.baseWeight;
  if (cause.key === "tool_accident" && basisDomains.includes("activity.manual_labor")) weight *= 3;
  if (cause.key === "intentional_blade_conflict" && (
    basisDomains.includes("activity.violence_exposure")
    || basisDomains.includes("social.military")
    || basisDomains.includes("social.criminal")
  )) weight *= 4;
  if (cause.key === "medical_incision_or_puncture" && marker.appearance.texture.includes("缝合")) weight *= 4;
  if (cause.key === "animal_scratch_or_bite" && marker.markerType === "scar_puncture_cluster") {
    if (marker.count < 2 || (marker.geometry.spacingMm ?? 0) < 4) return 0;
    weight *= 1.6;
  }
  return weight;
};

export const generateMarkerOriginFacet = (input: {
  appearance: CharacterObservableAppearanceV2;
  markerId: string;
  characterSeed: string;
}) => {
  const marker = input.appearance.markers.find((entry) => entry.markerId === input.markerId);
  if (!marker?.originFacetKey) throw new Error("这个个体标志没有可定型的原因分面");
  const subSeed = `${input.characterSeed}|${marker.originFacetKey}`;
  const random = new SeededRandom(`${MARKER_ORIGIN_GENERATOR_VERSION}|${subSeed}`);
  const components = input.appearance.componentInstances.flatMap((instance) => {
    const definition = CHARACTER_GENERATION_COMPONENT_BY_KEY.get(instance.componentKey);
    return definition ? [definition] : [];
  }) as CharacterGenerationComponentDefinition[];
  const basisDomainKeys = selectBasisDomains(components, random.derive("domains"), {
    allowedDomains: allowedBasisDomains,
    maximumCandidates: 5,
  });
  const candidates = MARKER_ORIGIN_CAUSES
    .filter((cause) => cause.compatibleMarkerTypes.includes(marker.markerType))
    .map((cause) => ({ value: cause, weight: causeWeight(cause, basisDomainKeys, marker) }))
    .filter((entry) => entry.weight > 0);
  if (candidates.length === 0) throw new Error(`标志形态 ${marker.markerType} 没有兼容原因模板`);
  const cause = random.derive("cause").weightedPick(candidates);
  const payload = MarkerOriginFacetPayloadSchema.parse({
    markerId: marker.markerId,
    markerType: marker.markerType,
    cause: {
      causeKey: cause.key,
      eventDomainKeys: cause.eventDomainKeys,
      mechanismKey: cause.mechanismKey,
      bodyPartKey: marker.bodyPartKey,
      markerId: marker.markerId,
      intentional: cause.intentional,
      narrativeStatus: "event_skeleton_only",
    },
  });
  return {
    facetKey: marker.originFacetKey,
    payload,
    subSeed,
    basisComponentKeys: input.appearance.componentInstances.map((entry) => entry.componentKey),
    basisDomainKeys,
  };
};

export class CharacterFacetMaterializer {
  public constructor(private readonly database: DatabaseSession) {}

  public buildProgressiveBasisSources(input: {
    appearance: CharacterObservableAppearanceV2 | null;
    facets: Awaited<ReturnType<CharacterFacetRepository["findByCharacterIds"]>>;
    targetFacetKey: ProgressiveCharacterFacetKey;
  }): ProgressiveFacetBasisSource[] {
    const sources: ProgressiveFacetBasisSource[] = [];
    if (input.appearance) {
      const appearanceDefinitions = input.appearance.componentInstances.flatMap((instance) => {
        const definition = CHARACTER_GENERATION_COMPONENT_BY_KEY.get(instance.componentKey);
        return definition ? [definition] : [];
      });
      const appearanceFacet = input.facets.find((facet) => facet.facetKey === "appearance.base");
      const appearanceSource = createProgressiveFacetBasisSource({
        facetKey: "appearance.base",
        generatorVersion: appearanceFacet?.generatorVersion ?? input.appearance.generator.generatorVersion,
        componentKeys: input.appearance.componentInstances.map((entry) => entry.componentKey),
        domainWeights: appearanceDefinitions.flatMap((definition) => definition.domains),
      });
      if (appearanceSource) sources.push(appearanceSource);
    }

    for (const facet of input.facets) {
      if (facet.facetKey === input.targetFacetKey || facet.facetKey === "appearance.base") continue;
      const progressiveSource = readProgressiveFacetBasisSource(facet);
      if (progressiveSource) {
        sources.push(progressiveSource);
        continue;
      }
      if (facet.facetKey === "occupation.primary") {
        const occupation = OccupationFacetPayloadSchema.safeParse(facet.payload);
        if (!occupation.success) continue;
        const source = createProgressiveFacetBasisSource({
          facetKey: facet.facetKey,
          generatorVersion: facet.generatorVersion,
          componentKeys: [],
          domainWeights: occupation.data.activityDomainKeys.map((key) => ({ key, weight: 1 })),
        });
        if (source) sources.push(source);
        continue;
      }
      if (facet.facetKey.startsWith("marker_origin:")) {
        const markerOrigin = MarkerOriginFacetPayloadSchema.safeParse(facet.payload);
        if (!markerOrigin.success) continue;
        const source = createProgressiveFacetBasisSource({
          facetKey: facet.facetKey,
          generatorVersion: facet.generatorVersion,
          componentKeys: [],
          domainWeights: markerOrigin.data.cause.eventDomainKeys.map((key) => ({ key, weight: 1 })),
        });
        if (source) sources.push(source);
      }
    }
    return sources;
  }

  public async materializeMarkerOrigin(input: {
    lifeId: string;
    characterId: string;
    markerId: string;
    worldTime: string;
    materializedBy: "simulation" | "developer" | "migration" | "authored_anchor";
  }) {
    const character = await new CharacterRepository(this.database).findByIdInLife(input.characterId, input.lifeId);
    if (!character) throw new Error("没有找到需要定型标志原因的角色");
    const state = (await new CharacterStateRepository(this.database).findByCharacterIds([input.characterId])).get(input.characterId);
    if (!state?.profile.appearance || state.profile.appearance.version !== 2) {
      throw new Error("角色没有可供原因定型的结构化外貌 v2");
    }
    const marker = state.profile.appearance.markers.find((entry) => entry.markerId === input.markerId);
    if (!marker?.originFacetKey) throw new Error("这个个体标志没有可定型的原因分面");
    const repository = new CharacterFacetRepository(this.database);
    const existing = await repository.find(input.characterId, marker.originFacetKey);
    if (existing) return { record: existing, created: false };

    const generated = generateMarkerOriginFacet({
      appearance: state.profile.appearance,
      markerId: marker.markerId,
      characterSeed: character.generationSeed ?? character.id,
    });
    return new CharacterFacetRepository(this.database).materialize({
      characterId: input.characterId,
      facetKey: generated.facetKey,
      payload: generated.payload,
      generatorVersion: MARKER_ORIGIN_GENERATOR_VERSION,
      subSeed: generated.subSeed,
      basisComponentKeys: generated.basisComponentKeys,
      basisDomainKeys: generated.basisDomainKeys,
      materializedBy: input.materializedBy,
      materializedAtWorldTime: input.worldTime,
    });
  }

  public async materializeOccupation(input: {
    lifeId: string;
    characterId: string;
    worldTime: string;
    materializedBy: "simulation" | "developer" | "migration" | "authored_anchor";
  }) {
    const character = await new CharacterRepository(this.database).findByIdInLife(input.characterId, input.lifeId);
    if (!character) throw new Error("没有找到需要定型职业的角色");
    if (character.creationMode !== "random_generated" || !character.generationSeed) {
      throw new Error("非随机生成角色的职业必须由作者明确补录，不能自动猜测");
    }
    const repository = new CharacterFacetRepository(this.database);
    const existing = await repository.find(input.characterId, "occupation.primary");
    if (existing) return { record: existing, created: false };

    const anchor = await new CharacterGenerationRepository(this.database).findAnchor(input.characterId);
    const anchoredOccupation = anchor ? generatePublicRoleOccupationFacet(
      anchor.commandConstraints.publicRoleKey,
      anchor.commandConstraints.anchorDomainKeys,
    ) : null;
    if (anchoredOccupation) {
      return repository.materialize({
        characterId: input.characterId,
        facetKey: "occupation.primary",
        payload: anchoredOccupation.payload,
        generatorVersion: OCCUPATION_GENERATOR_VERSION,
        subSeed: `${character.generationSeed}|occupation.primary`,
        basisComponentKeys: anchoredOccupation.basisComponentKeys,
        basisDomainKeys: anchoredOccupation.basisDomainKeys,
        materializedBy: input.materializedBy,
        materializedAtWorldTime: input.worldTime,
      });
    }

    const state = (await new CharacterStateRepository(this.database).findByCharacterIds([input.characterId])).get(input.characterId);
    if (!state?.profile.appearance || state.profile.appearance.version !== 2) {
      throw new Error("普通人口角色缺少可供职业定型的结构化外貌 v2");
    }

    const generated = generateOccupationFacet(
      state.profile.appearance,
      character.generationSeed,
      state.skills,
    );
    const subSeed = `${character.generationSeed}|occupation.primary`;
    return repository.materialize({
      characterId: input.characterId,
      facetKey: "occupation.primary",
      payload: generated.payload,
      generatorVersion: OCCUPATION_GENERATOR_VERSION,
      subSeed,
      basisComponentKeys: generated.basisComponentKeys,
      basisDomainKeys: generated.basisDomainKeys,
      materializedBy: input.materializedBy,
      materializedAtWorldTime: input.worldTime,
    });
  }

  public async materializeProgressiveFacet(input: {
    lifeId: string;
    characterId: string;
    facetKey: ProgressiveCharacterFacetKey;
    worldTime: string;
    materializedBy: "simulation" | "developer" | "migration" | "authored_anchor";
  }) {
    const facetKey = ProgressiveCharacterFacetKeySchema.parse(input.facetKey);
    if (facetKey !== "speech.observable") {
      throw new Error(`人物经历分面 ${facetKey} 必须通过人物事件骨架定型`);
    }
    const character = await new CharacterRepository(this.database).findByIdInLife(input.characterId, input.lifeId);
    if (!character) throw new Error("没有找到需要逐面定型的角色");
    if (character.creationMode !== "random_generated" || !character.generationSeed) {
      throw new Error("非随机生成角色的分面必须由作者明确补录，不能自动猜测");
    }
    const repository = new CharacterFacetRepository(this.database);
    const existing = await repository.find(input.characterId, facetKey);
    if (existing) return { record: existing, created: false };

    const state = (await new CharacterStateRepository(this.database).findByCharacterIds([input.characterId])).get(input.characterId);
    const anchor = await new CharacterGenerationRepository(this.database).findAnchor(input.characterId);
    if (!state && !anchor) throw new Error("角色缺少逐面定型所需的基础状态或最小底稿");
    const facets = await repository.findByCharacterIds([input.characterId]);
    const basisSources = this.buildProgressiveBasisSources({
      appearance: state?.profile.appearance?.version === 2 ? state.profile.appearance : null,
      facets,
      targetFacetKey: facetKey,
    });
    const commandSource = anchor ? createProgressiveFacetBasisSource({
      facetKey: "creation.command",
      generatorVersion: character.generatorVersion ?? "character-draft-v1",
      componentKeys: [],
      domainWeights: anchor.commandConstraints.anchorDomainKeys.map((key) => ({ key, weight: 1 })),
    }) : null;
    if (commandSource) basisSources.push(commandSource);
    const generated = generateProgressiveCharacterFacet({
      facetKey,
      characterSeed: character.generationSeed,
      basisSources,
    });
    return repository.materialize({
      characterId: input.characterId,
      facetKey,
      payload: generated.payload,
      generatorVersion: PROGRESSIVE_FACET_GENERATOR_VERSION,
      subSeed: generated.subSeed,
      basisComponentKeys: generated.basisComponentKeys,
      basisDomainKeys: generated.basisDomainKeys,
      materializedBy: input.materializedBy,
      materializedAtWorldTime: input.worldTime,
    });
  }
}
