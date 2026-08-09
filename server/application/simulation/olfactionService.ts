import {
  OlfactoryObservationSchema,
  type OdorContribution,
  type OdorKey,
  type OlfactoryObservation,
} from "../../../shared/contracts/olfaction";
import type { DevelopmentCharacterSnapshot } from "../../../shared/contracts/character";
import type { AppDatabase } from "../../infrastructure/db/client";
import { WorldEntityRepository } from "../../modules/simulation/entities/repositories/worldEntityRepository";
import {
  OdorSourceRepository,
  currentOdorIntensity,
} from "../../modules/simulation/perception/repositories/odorSourceRepository";

export const ODOR_DESCRIPTIONS: Record<OdorKey, string> = {
  natural_body: "暖肤调：像晒暖的干净棉布，带一点皂感和微咸的体温气息",
  stale_sweat: "咸涩织物调：汗盐、潮热棉布和一点发酸的旧衣气息",
  damp_textile: "潮湿水汽调：湿棉布、冷水汽，尾端带一点阴湿木头的气息",
  smoke_residue: "烟熏木质调：冷烟、焦木和细灰烬的气息附在表面",
  dust_residue: "干燥土壤调：晒干的泥土、粉尘和旧纸张般的干涩气息",
  oil_chemical: "矿物机油调：机油、金属和溶剂混成一股锐利气息",
  saltwater_residue: "咸湿海风调：海盐、湿布和很轻的藻腥气息",
  fragrance: "清甜花香调：柑橘皮、白花和干净麝香依次浮出来",
  blood: "金属腥气调：潮湿铁锈和生肉般的气息，还混着一点温热的咸味",
  antiseptic: "清冷药皂调：酒精、消毒水和干燥棉纱的气息",
};

const directSourceKind = (
  entityId: string,
  subjectEntityId: string,
  locationByEntityId: Map<string, { parentEntityId: string | null; relation: string | null }>,
): OdorContribution["sourceKind"] => {
  if (entityId === subjectEntityId) return "body_surface";
  let current = entityId;
  while (current !== subjectEntityId) {
    const location = locationByEntityId.get(current);
    if (!location?.parentEntityId) return "carried_item";
    if (location.parentEntityId === subjectEntityId) {
      return location.relation === "equipped" ? "worn_item" : "carried_item";
    }
    current = location.parentEntityId;
  }
  return "carried_item";
};

export class OlfactionService {
  public constructor(private readonly database: AppDatabase) {}

  public async inspectCharacter(input: {
    lifeId: string;
    roomId: string;
    observer: DevelopmentCharacterSnapshot;
    target: DevelopmentCharacterSnapshot;
    worldTime: string;
    distanceMeters: number;
  }): Promise<OlfactoryObservation> {
    const worldEntityRepository = new WorldEntityRepository(this.database);
    const [aggregates, sources, subjectEntityId] = await Promise.all([
      worldEntityRepository.findByLifeId(input.lifeId),
      new OdorSourceRepository(this.database).findByLifeRoom(input.lifeId, input.roomId),
      worldEntityRepository.findCharacterSubjectEntityId(input.target.identity.id),
    ]);
    const subject = aggregates.find((aggregate) => aggregate.entity.id === subjectEntityId);
    if (!subject) return OlfactoryObservationSchema.parse({
      detected: false,
      tier: null,
      facts: [],
      contributions: [],
      reasonCodes: ["character_subject_unregistered"],
      rulesVersion: 1,
    });

    const locationByEntityId = new Map(aggregates.map((aggregate) => [aggregate.entity.id, aggregate.location]));
    const aggregateByEntityId = new Map(aggregates.map((aggregate) => [aggregate.entity.id, aggregate]));
    const belongsToSubject = (entityId: string) => {
      let current: string | null = entityId;
      const visited = new Set<string>();
      while (current) {
        if (current === subject.entity.id) return true;
        if (visited.has(current)) return false;
        visited.add(current);
        current = locationByEntityId.get(current)?.parentEntityId ?? null;
      }
      return false;
    };
    const containerTransmission = (entityId: string) => {
      let factor = 1;
      let current: string | null = entityId;
      const visited = new Set<string>();
      while (current && current !== subject.entity.id) {
        if (visited.has(current)) return 0;
        visited.add(current);
        const location = locationByEntityId.get(current);
        if (!location?.parentEntityId) break;
        if (location.relation === "contained") {
          const parent = aggregateByEntityId.get(location.parentEntityId);
          const openable = parent?.componentStates.find((state) => state.componentKey === "openable");
          const isOpen = openable?.componentKey === "openable" && openable.data.isOpen;
          factor *= isOpen ? 0.65 : 0.15;
        }
        current = location.parentEntityId;
      }
      return factor;
    };

    const sensitivityFactor = 0.5 + input.observer.senses.olfactorySensitivity / 100;
    const contributions: OdorContribution[] = [];
    for (const source of sources) {
      const currentIntensity = currentOdorIntensity(source, input.worldTime);
      if (currentIntensity <= 0) continue;
      let sourceKind: OdorContribution["sourceKind"] | null = null;
      let transmission = source.transmissionFactor;
      if (source.sourceKind === "entity" && source.sourceEntityId && belongsToSubject(source.sourceEntityId)) {
        sourceKind = directSourceKind(source.sourceEntityId, subject.entity.id, locationByEntityId);
        transmission *= containerTransmission(source.sourceEntityId);
      } else if (source.sourceKind === "environment" && source.xMeters !== null && source.yMeters !== null) {
        const environmentDistance = Math.hypot(
          source.xMeters - input.target.spatial.xMeters,
          source.yMeters - input.target.spatial.yMeters,
        );
        if (environmentDistance <= 1.5) {
          sourceKind = "environment";
          transmission *= Math.max(0.1, 1 - environmentDistance / 2);
        }
      }
      if (!sourceKind) continue;
      const perceivedIntensity = Math.max(
        0,
        currentIntensity * transmission * sensitivityFactor - input.distanceMeters * 6,
      );
      if (perceivedIntensity < 3) continue;
      contributions.push({
        odorKey: source.odorKey,
        sourceKind,
        currentIntensity: Math.round(currentIntensity * 100) / 100,
        perceivedIntensity: Math.round(perceivedIntensity * 100) / 100,
        // 普通感知结果不暴露完全遮挡物的实体 ID；开发者可从正式来源仓储追查。
        sourceEntityId: null,
      });
    }
    contributions.sort((first, second) => second.perceivedIntensity - first.perceivedIntensity || first.odorKey.localeCompare(second.odorKey));
    const strongest = contributions[0]?.perceivedIntensity ?? 0;
    if (strongest < 5) return OlfactoryObservationSchema.parse({
      detected: false,
      tier: null,
      facts: ["没有辨认出稳定气味"],
      contributions: [],
      reasonCodes: ["below_olfactory_threshold"],
      rulesVersion: 1,
    });
    const tier = strongest >= 30 ? "strong" : strongest >= 15 ? "clear" : "faint";
    return OlfactoryObservationSchema.parse({
      detected: true,
      tier,
      facts: [...new Set(contributions.map((entry) => ODOR_DESCRIPTIONS[entry.odorKey]))],
      contributions,
      reasonCodes: ["source_aggregation"],
      rulesVersion: 1,
    });
  }
}
