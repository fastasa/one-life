import {
  CharacterObservableAppearanceV2Schema,
  type CharacterObservableAppearanceV2,
} from "../../../../../shared/contracts/observable";
import {
  CharacterGenerationComponentInstanceSchema,
  CharacterMarkerInstanceSchema,
  type CharacterGenerationComponentInstance,
  type CharacterMarkerInstance,
  type GenerationDomainKey,
} from "../../../../../shared/contracts/characterGeneration";
import {
  CHARACTER_GENERATION_COMPONENT_BY_KEY,
  componentsInFamily,
  type CharacterGenerationComponentDefinition,
} from "./componentCatalog";
import { SeededRandom, stableUuidFromSeed } from "./seededRandom";

export const CHARACTER_APPEARANCE_GENERATOR_VERSION = "character-appearance-v2.2";

export type GenerateCharacterAppearanceInput = {
  seed: string;
  sexAtBirth: "female" | "male";
  ageYears: number;
  source?: "generated" | "developer_defined" | "migration";
  anchorDomainKeys?: GenerationDomainKey[];
  forcedComponentKeys?: string[];
};

const round = (value: number, decimals = 1) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const componentInstance = (
  definition: CharacterGenerationComponentDefinition,
  parameters: Record<string, string | number | boolean> = {},
): CharacterGenerationComponentInstance => CharacterGenerationComponentInstanceSchema.parse({
  componentKey: definition.key,
  componentVersion: definition.version,
  parameters,
});

const resolveForcedDefinitions = (keys: readonly string[]) => keys.map((key) => {
  const definition = CHARACTER_GENERATION_COMPONENT_BY_KEY.get(key);
  if (!definition || definition.status === "retired") throw new Error(`未知或已退役的角色生成组件：${key}`);
  return definition;
});

const chooseDefinition = (
  family: string,
  random: SeededRandom,
  forced: readonly CharacterGenerationComponentDefinition[],
  weights: Readonly<Record<string, number>> = {},
) => {
  const forcedInFamily = forced.filter((entry) => entry.family === family);
  if (forcedInFamily.length > 1) throw new Error(`同一组件族 ${family} 被强制选择多次`);
  if (forcedInFamily[0]) return forcedInFamily[0];
  const candidates = componentsInFamily(family);
  return random.weightedPick(candidates.map((entry) => ({
    value: entry,
    weight: weights[entry.key] ?? entry.rarityWeight,
  })));
};

const assertCompatible = (definitions: readonly CharacterGenerationComponentDefinition[]) => {
  const keys = new Set(definitions.map((entry) => entry.key));
  for (const definition of definitions) {
    for (const required of definition.requires) {
      if (!keys.has(required)) throw new Error(`组件 ${definition.key} 缺少必要组件 ${required}`);
    }
    for (const conflict of definition.conflicts) {
      if (keys.has(conflict)) throw new Error(`组件 ${definition.key} 与 ${conflict} 冲突`);
    }
  }
};

const activityTraceWeights = (anchorDomains: readonly GenerationDomainKey[]) => ({
  "trace.endurance_trained": anchorDomains.includes("activity.endurance") ? 150 : 22,
  "trace.lower_body_power": anchorDomains.includes("activity.strength_training") ? 100 : 15,
  "trace.upper_body_strength": anchorDomains.includes("activity.strength_training") ? 100 : 15,
  "trace.manual_hand_wear": anchorDomains.includes("activity.manual_labor") ? 140 : 18,
  "trace.precision_finger_wear": anchorDomains.includes("activity.precision_work") ? 140 : 18,
  "trace.formal_presentation": anchorDomains.includes("social.formal_work") ? 140 : 20,
  "trace.care_hand_hygiene": anchorDomains.includes("activity.care_work")
    ? 140
    : anchorDomains.includes("social.service_work") ? 100 : 16,
});

const createMarker = (
  definition: CharacterGenerationComponentDefinition,
  random: SeededRandom,
  seed: string,
  ordinal: number,
): CharacterMarkerInstance => {
  const markerId = stableUuidFromSeed(`${seed}|marker|${ordinal}|${definition.key}`);
  const bodyLocations = [
    { bodyPartKey: "face", side: "center" as const, surfaceRegionKey: "cheek" },
    { bodyPartKey: "left_forearm", side: "left" as const, surfaceRegionKey: "outer_forearm" },
    { bodyPartKey: "right_forearm", side: "right" as const, surfaceRegionKey: "outer_forearm" },
    { bodyPartKey: "left_lower_leg", side: "left" as const, surfaceRegionKey: "front_lower_leg" },
    { bodyPartKey: "right_lower_leg", side: "right" as const, surfaceRegionKey: "front_lower_leg" },
    { bodyPartKey: "left_hand", side: "left" as const, surfaceRegionKey: "palm" },
    { bodyPartKey: "right_hand", side: "right" as const, surfaceRegionKey: "palm" },
  ];
  const location = random.pick(bodyLocations);
  const base = {
    markerId,
    markerType: definition.key.replace("marker.", "").replaceAll(".", "_"),
    ...location,
    count: 1,
    firstVisibleTier: location.bodyPartKey === "face" ? "near" as const : "intimate" as const,
    originFacetKey: definition.key.includes("scar_") ? `marker_origin:${markerId}` : null,
  };

  if (definition.key === "marker.freckles") {
    return CharacterMarkerInstanceSchema.parse({
      ...base,
      bodyPartKey: "face",
      side: "center",
      surfaceRegionKey: "nose_and_cheeks",
      count: random.integer(18, 70),
      geometry: { shape: "scattered_round_points", areaMm2: round(random.range(80, 360), 0), edge: "soft" },
      appearance: { color: "浅褐色", relief: "flat", texture: "与周围皮肤齐平", healingStage: "mature" },
      firstVisibleTier: "near",
      domainWeights: [
        { key: "body.pigmentation", weight: 0.75 },
        { key: "environment.sun", weight: 0.25 },
      ],
      originFacetKey: null,
    });
  }
  if (definition.key === "marker.mole") {
    return CharacterMarkerInstanceSchema.parse({
      ...base,
      bodyPartKey: "face",
      side: random.pick(["left", "right"] as const),
      surfaceRegionKey: random.pick(["under_eye", "cheek", "jawline"]),
      geometry: { shape: "round", lengthMm: round(random.range(1.2, 4), 1), widthMm: round(random.range(1.2, 4), 1), edge: "clear" },
      appearance: { color: "深褐色", relief: random.chance(0.2) ? "raised" : "flat", texture: "表面完整", healingStage: "mature" },
      firstVisibleTier: "intimate",
      domainWeights: [{ key: "body.pigmentation", weight: 0.75 }],
      originFacetKey: null,
    });
  }
  if (definition.key === "marker.callus") {
    const hand = random.pick(["left", "right"] as const);
    return CharacterMarkerInstanceSchema.parse({
      ...base,
      bodyPartKey: `${hand}_hand`,
      side: hand,
      surfaceRegionKey: random.pick(["palm", "finger_pads"]),
      count: random.integer(1, 4),
      geometry: { shape: "irregular_patch", areaMm2: round(random.range(45, 320), 0), edge: "gradual" },
      appearance: { color: "浅黄褐色", relief: "raised", texture: "角质增厚并有细密纹路", healingStage: "mature" },
      firstVisibleTier: "intimate",
      domainWeights: [
        { key: "body.injury_abrasion", weight: 0.5 },
        { key: "activity.manual_labor", weight: 0.5 },
      ],
      originFacetKey: null,
    });
  }

  if (definition.key === "marker.scar_linear_narrow") {
    return CharacterMarkerInstanceSchema.parse({
      ...base,
      geometry: {
        shape: "linear_or_gently_curved",
        lengthMm: round(random.range(10, 180), 1),
        widthMm: round(random.range(0.5, 8), 1),
        orientationDegrees: round(random.range(0, 360), 0),
        edge: random.pick(["clean", "slightly_irregular"]),
      },
      appearance: { color: random.pick(["浅于周围肤色", "淡褐色", "淡粉褐色"]), relief: random.pick(["flat", "raised", "depressed"]), texture: random.chance(0.25) ? "边缘留有稀疏缝合点" : "表面平滑", healingStage: "mature" },
      domainWeights: [{ key: "body.injury_sharp", weight: 1 }],
    });
  }
  if (definition.key === "marker.scar_irregular_abrasion") {
    return CharacterMarkerInstanceSchema.parse({
      ...base,
      geometry: { shape: "irregular_patch", areaMm2: round(random.range(50, 5_000), 0), orientationDegrees: round(random.range(0, 360), 0), edge: "irregular" },
      appearance: { color: random.pick(["浅褐色", "暗粉褐色", "浅于周围肤色"]), relief: random.pick(["flat", "mixed"]), texture: "表面纹理较周围粗糙", healingStage: "mature" },
      domainWeights: [{ key: "body.injury_abrasion", weight: 1 }],
    });
  }
  if (definition.key === "marker.scar_puncture_cluster") {
    const count = random.integer(1, 6);
    return CharacterMarkerInstanceSchema.parse({
      ...base,
      count,
      geometry: { shape: count === 1 ? "single_puncture" : "puncture_cluster", widthMm: round(random.range(1, 12), 1), spacingMm: round(random.range(4, 28), 1), edge: "round_or_oval" },
      appearance: { color: "浅褐色", relief: "depressed", texture: "点状浅凹", healingStage: "mature" },
      domainWeights: [{ key: "body.injury_sharp", weight: 0.75 }],
    });
  }
  if (definition.key === "marker.scar_burn_patch") {
    return CharacterMarkerInstanceSchema.parse({
      ...base,
      geometry: { shape: "irregular_burn_patch", areaMm2: round(random.range(100, 20_000), 0), edge: "irregular_fading" },
      appearance: { color: random.pick(["深浅不均的褐色", "浅粉褐色", "局部色素减退"]), relief: "mixed", texture: random.chance(0.3) ? "表面收紧并有细小皱褶" : "表面纹理不均", healingStage: "mature" },
      firstVisibleTier: random.chance(0.35) ? "near" : "intimate",
      domainWeights: [{ key: "body.burn_mark", weight: 1 }],
    });
  }
  throw new Error(`尚未实现个体标志生成：${definition.key}`);
};

export const generateCharacterAppearance = (
  input: GenerateCharacterAppearanceInput,
): CharacterObservableAppearanceV2 => {
  if (!Number.isInteger(input.ageYears) || input.ageYears < 0 || input.ageYears > 150) {
    throw new Error(`角色年龄超出生成范围：${input.ageYears}`);
  }
  const random = new SeededRandom(`${CHARACTER_APPEARANCE_GENERATOR_VERSION}|${input.seed}`);
  const forced = resolveForcedDefinitions(input.forcedComponentKeys ?? []);
  const anchorDomains = input.anchorDomainKeys ?? [];
  const selected: CharacterGenerationComponentDefinition[] = [];
  const add = (definition: CharacterGenerationComponentDefinition) => {
    if (!selected.some((entry) => entry.key === definition.key)) selected.push(definition);
    return definition;
  };

  const activityTrace = add(chooseDefinition("activity_trace", random.derive("activity"), forced, activityTraceWeights(anchorDomains)));
  const environmentTrace = forced.find((entry) => entry.family === "environment_trace")
    ?? (random.chance(0.38)
      ? chooseDefinition("environment_trace", random.derive("environment"), forced, {
        "exposure.outdoor_sun": anchorDomains.includes("environment.sun") ? 120 : 55,
        "exposure.smoke": anchorDomains.includes("environment.smoke") ? 80 : 8,
        "exposure.dust": anchorDomains.includes("environment.dust") ? 100 : 25,
        "exposure.oil_chemical": anchorDomains.includes("environment.oil_chemical") ? 80 : 6,
        "exposure.water_salt": anchorDomains.includes("environment.water_salt") ? 100 : 10,
        "exposure.heat_cold": anchorDomains.includes("environment.heat_cold") ? 100 : 10,
      })
      : null);
  if (environmentTrace) add(environmentTrace);

  const lowPigmentation = forced.some((entry) => entry.key === "bundle.low_pigmentation") || random.chance(0.004);
  if (lowPigmentation) add(CHARACTER_GENERATION_COMPONENT_BY_KEY.get("bundle.low_pigmentation")!);

  const baseMean = input.sexAtBirth === "female" ? 162 : 175;
  const ageHeightAdjustment = input.ageYears > 65 ? -(input.ageYears - 65) * 0.08 : 0;
  const rawHeight = Math.max(145, Math.min(205, random.normal(baseMean + ageHeightAdjustment, 7.2)));
  const heightKey = rawHeight < baseMean - 5 ? "height.short" : rawHeight > baseMean + 5 ? "height.tall" : "height.average";
  const height = add(forced.find((entry) => entry.family === "height") ?? CHARACTER_GENERATION_COMPONENT_BY_KEY.get(heightKey)!);

  const frame = add(chooseDefinition("frame", random.derive("frame"), forced));
  const buildWeights: Record<string, number> = {
    "build.lean": activityTrace.key === "trace.endurance_trained" ? 180 : 70,
    "build.average": activityTrace.key === "trace.endurance_trained" ? 90 : 110,
    "build.soft": activityTrace.key === "trace.endurance_trained"
      ? 0
      : activityTrace.key === "trace.formal_presentation" ? 80 : 55,
    "build.muscular": activityTrace.key.includes("strength") || activityTrace.key === "trace.lower_body_power" ? 165 : 40,
  };
  const build = add(chooseDefinition("build", random.derive("build"), forced, buildWeights));
  const proportion = add(chooseDefinition("proportion", random.derive("proportion"), forced, {
    "proportion.long_legs": activityTrace.key === "trace.endurance_trained" ? 100 : 65,
    "proportion.balanced": 120,
    "proportion.long_torso": 65,
  }));
  add(chooseDefinition("posture", random.derive("posture"), forced, {
    "posture.relaxed_upright": 100,
    "posture.slight_forward": activityTrace.key === "trace.formal_presentation" ? 90 : 55,
    "posture.shoulders_in": 45,
    "posture.stable_open": activityTrace.key.includes("strength") || activityTrace.key === "trace.lower_body_power" ? 130 : 70,
  }));
  const gait = add(chooseDefinition("gait", random.derive("gait"), forced, {
    "gait.light": activityTrace.key === "trace.endurance_trained" ? 150 : 65,
    "gait.steady": 120,
    "gait.heavy": build.key === "build.muscular" || build.key === "build.soft" ? 90 : 45,
    "gait.cautious": input.ageYears > 65 ? 130 : 45,
  }));

  const skin = add(lowPigmentation
    ? CHARACTER_GENERATION_COMPONENT_BY_KEY.get("skin.porcelain")!
    : chooseDefinition("skin", random.derive("skin"), forced, environmentTrace?.key === "exposure.outdoor_sun" ? {
      "skin.porcelain": 25,
      "skin.fair": 55,
      "skin.light_beige": 95,
      "skin.warm_beige": 120,
      "skin.olive": 100,
      "skin.brown": 80,
      "skin.deep_brown": 45,
    } : {}));
  add(lowPigmentation
    ? CHARACTER_GENERATION_COMPONENT_BY_KEY.get("hair.white_blond")!
    : input.ageYears > 60 && random.chance(Math.min(0.8, (input.ageYears - 45) / 45))
      ? CHARACTER_GENERATION_COMPONENT_BY_KEY.get("hair.grey")!
      : chooseDefinition("hair_pigment", random.derive("hair-pigment"), forced, {
        "hair.black": 120,
        "hair.dark_brown": 110,
        "hair.brown": 70,
        "hair.light_brown": 30,
        "hair.grey": input.ageYears > 45 ? 20 : 1,
        "hair.white_blond": 8,
      }));
  add(chooseDefinition("hair_texture", random.derive("hair-texture"), forced));
  const hairLength = add(chooseDefinition("hair_length", random.derive("hair-length"), forced));
  add(chooseDefinition("brow", random.derive("brow"), forced));
  add(lowPigmentation
    ? CHARACTER_GENERATION_COMPONENT_BY_KEY.get("iris.blue_grey")!
    : chooseDefinition("iris", random.derive("iris"), forced, {
      "iris.dark_brown": 120,
      "iris.brown": 100,
      "iris.hazel": 35,
      "iris.grey": 18,
      "iris.blue_grey": 18,
    }));

  const markerDefinitions: CharacterGenerationComponentDefinition[] = [];
  for (const forcedMarker of forced.filter((entry) => entry.family === "marker")) markerDefinitions.push(forcedMarker);
  const markerRandom = random.derive("markers");
  if (markerDefinitions.length === 0 && markerRandom.chance(0.68)) {
    markerDefinitions.push(markerRandom.weightedPick(componentsInFamily("marker").map((entry) => ({
      value: entry,
      weight: entry.rarityWeight,
    }))));
    if (markerRandom.chance(0.18)) {
      const remaining = componentsInFamily("marker").filter((entry) => !markerDefinitions.some((selectedMarker) => selectedMarker.key === entry.key));
      markerDefinitions.push(markerRandom.weightedPick(remaining.map((entry) => ({ value: entry, weight: entry.rarityWeight }))));
    }
  }
  markerDefinitions.forEach(add);
  assertCompatible(selected);

  const heightCentimeters = round(rawHeight, 1);
  const frameAdjustment = frame.key === "frame.narrow" ? -2.5 : frame.key === "frame.broad" ? 3.5 : 0;
  const shoulderWidthCentimeters = round(heightCentimeters * (input.sexAtBirth === "female" ? 0.225 : 0.24) + frameAdjustment + random.range(-1.2, 1.2), 1);
  const hipWidthCentimeters = round(heightCentimeters * (input.sexAtBirth === "female" ? 0.205 : 0.185) + (frameAdjustment * 0.7) + random.range(-1, 1), 1);
  const legRatio = proportion.key === "proportion.long_legs" ? 0.51 : proportion.key === "proportion.long_torso" ? 0.46 : 0.485;
  const legLengthCentimeters = round(heightCentimeters * legRatio + random.range(-1.2, 1.2), 1);
  const bmiRange = build.key === "build.lean" ? [18.5, 21.8]
    : build.key === "build.soft" ? [24, 30]
      : build.key === "build.muscular"
        ? activityTrace.key === "trace.endurance_trained" ? [21.5, 25.5] : [22.5, 28.5]
        : activityTrace.key === "trace.endurance_trained" ? [19.5, 23.5] : [20.5, 25];
  const weightKilograms = round(random.range(bmiRange[0]!, bmiRange[1]!) * (heightCentimeters / 100) ** 2, 1);
  const bodyDepthCentimeters = round(shoulderWidthCentimeters * (build.key === "build.soft" ? 0.7 : build.key === "build.muscular" ? 0.64 : 0.58), 1);
  const markers = markerDefinitions.map((definition, index) => createMarker(
    definition,
    markerRandom.derive(String(index)),
    input.seed,
    index,
  ));

  const numericParameters = new Map<string, Record<string, string | number | boolean>>([
    [height.key, { heightCentimeters }],
    [frame.key, { shoulderWidthCentimeters, hipWidthCentimeters }],
    [build.key, { weightKilograms }],
    [proportion.key, { legLengthCentimeters }],
    [gait.key, { cadenceStepsPerMinute: random.integer(88, 124) }],
    [skin.key, { sunExposed: environmentTrace?.key === "exposure.outdoor_sun" }],
    [hairLength.key, { lengthCentimeters: hairLength.key === "hair_length.cropped" ? random.range(0.5, 3) : hairLength.key === "hair_length.short" ? random.range(3, 12) : hairLength.key === "hair_length.medium" ? random.range(12, 35) : random.range(35, 75) }],
  ]);

  return CharacterObservableAppearanceV2Schema.parse({
    version: 2,
    generator: {
      source: input.source ?? "generated",
      generatorVersion: CHARACTER_APPEARANCE_GENERATOR_VERSION,
      seed: input.seed,
    },
    visualBounds: {
      lengthMeters: round(shoulderWidthCentimeters / 100, 3),
      widthMeters: round(bodyDepthCentimeters / 100, 3),
      heightMeters: round(heightCentimeters / 100, 3),
    },
    measurements: {
      heightCentimeters,
      weightKilograms,
      shoulderWidthCentimeters,
      hipWidthCentimeters,
      legLengthCentimeters,
    },
    componentInstances: selected.map((definition) => componentInstance(
      definition,
      numericParameters.get(definition.key) ?? {},
    )),
    markers,
  });
};
