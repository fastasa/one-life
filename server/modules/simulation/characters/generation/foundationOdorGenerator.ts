import type { OdorKey } from "../../../../../shared/contracts/olfaction";
import type { CharacterObservableAppearanceV2 } from "../../../../../shared/contracts/observable";
import { SeededRandom } from "./seededRandom";

export const FOUNDATION_ODOR_GENERATOR_VERSION = "foundation-odor-v1.0";

export type FoundationOdorSource = {
  sourceTarget: "body_surface" | "worn_item";
  odorKey: OdorKey;
  initialIntensity: number;
  decayPerWorldMinute: number;
  basisComponentKey: string | null;
};

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * 只生成来源事实；人物当前闻起来怎样仍由感知服务在查询时聚合。
 */
export const generateFoundationOdorSources = (
  appearance: CharacterObservableAppearanceV2,
  seed: string,
  options: { hasWornItem: boolean },
): FoundationOdorSource[] => {
  const random = new SeededRandom(`${FOUNDATION_ODOR_GENERATOR_VERSION}|${seed}`);
  const componentKeys = new Set(appearance.componentInstances.map((entry) => entry.componentKey));
  const residueTarget = options.hasWornItem ? "worn_item" as const : "body_surface" as const;
  const sources: FoundationOdorSource[] = [{
    sourceTarget: "body_surface",
    odorKey: "natural_body",
    initialIntensity: round(random.range(10, 22)),
    decayPerWorldMinute: 0.002,
    basisComponentKey: null,
  }];
  const residueDefinitions: Array<{
    componentKey: string;
    odorKey: OdorKey;
    decayPerWorldMinute: number;
  }> = [
    { componentKey: "exposure.smoke", odorKey: "smoke_residue", decayPerWorldMinute: 0.08 },
    { componentKey: "exposure.dust", odorKey: "dust_residue", decayPerWorldMinute: 0.12 },
    { componentKey: "exposure.oil_chemical", odorKey: "oil_chemical", decayPerWorldMinute: 0.06 },
    { componentKey: "exposure.water_salt", odorKey: "saltwater_residue", decayPerWorldMinute: 0.1 },
  ];
  for (const definition of residueDefinitions) {
    if (!componentKeys.has(definition.componentKey)) continue;
    sources.push({
      sourceTarget: residueTarget,
      odorKey: definition.odorKey,
      initialIntensity: round(random.range(24, 46)),
      decayPerWorldMinute: definition.decayPerWorldMinute,
      basisComponentKey: definition.componentKey,
    });
  }
  if (
    options.hasWornItem
    && (componentKeys.has("trace.endurance_trained") || componentKeys.has("trace.manual_hand_wear"))
  ) {
    sources.push({
      sourceTarget: "worn_item",
      odorKey: "stale_sweat",
      initialIntensity: round(random.range(18, 34)),
      decayPerWorldMinute: 0.04,
      basisComponentKey: componentKeys.has("trace.endurance_trained")
        ? "trace.endurance_trained"
        : "trace.manual_hand_wear",
    });
  }
  return sources;
};
