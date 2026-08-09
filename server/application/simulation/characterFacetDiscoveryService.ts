import type { AppDatabase } from "../../infrastructure/db/client";
import { CharacterEventMaterializer } from "../../modules/simulation/characters/events/characterEventMaterializer";
import { loadCharacterExperienceContext } from "../../modules/simulation/characters/events/characterExperienceContext";
import { CharacterRepository } from "../../modules/simulation/characters/repositories/characterRepository";
import { WorldEventRepository } from "../../modules/simulation/characters/repositories/worldEventRepository";
import { CharacterFacetKnowledgeRepository } from "../../modules/simulation/perception/repositories/characterFacetKnowledgeRepository";
import { SimulationRuntimeError } from "../../modules/simulation/runtime/simulationRuntimeCoordinator";

type FacetDiscoveryInput = {
  lifeId: string;
  observerCharacterId: string;
  targetCharacterId: string;
  worldTime: string;
  sourceReference: string;
  sourceKind: "developer_probe";
  facetKey: "experience.known_events";
};

/**
 * 当前开发入口一次揭示 3～5 条冻结经历。人物经历与取得渠道分离；
 * 未来真实记录、交谈或第三方讲述只能决定揭示哪些事件，不能凭空创造叙述者关系。
 */
export class CharacterFacetDiscoveryService {
  public constructor(private readonly database: AppDatabase) {}

  public async discover(input: FacetDiscoveryInput) {
    return this.database.transaction(async (session) => {
      const worldEvents = new WorldEventRepository(session);
      await worldEvents.lockLifeGraph(input.lifeId);
      const characterRepository = new CharacterRepository(session);
      const observer = await characterRepository.findByIdInLife(input.observerCharacterId, input.lifeId);
      if (!observer) throw new SimulationRuntimeError("not_found", "观察者不属于这个人生");
      const target = await characterRepository.findByIdInLife(input.targetCharacterId, input.lifeId);
      if (!target) throw new SimulationRuntimeError("not_found", "目标人物不属于这个人生");

      const materialized = await new CharacterEventMaterializer(session).materializeExperienceFacet({
        lifeId: input.lifeId,
        characterId: input.targetCharacterId,
        worldTime: input.worldTime,
        materializedBy: "simulation",
      });
      const experienceContext = await loadCharacterExperienceContext({
        database: session,
        lifeId: input.lifeId,
        characterId: input.targetCharacterId,
        targetName: target.name,
        observedAtWorldTime: input.worldTime,
        eventIds: materialized.events.map((event) => event.id),
      });
      if (!experienceContext) throw new Error("人物经历已生成，但无法形成读取上下文");
      const knowledge = await new CharacterFacetKnowledgeRepository(session).remember({
        observerCharacterId: input.observerCharacterId,
        targetCharacterId: input.targetCharacterId,
        facetKey: input.facetKey,
        knowledgeLevel: 3,
        observedComponentKeys: materialized.record.basisComponentKeys,
        observedFacts: experienceContext.facts.map((fact) => fact.text),
        sourceKinds: [input.sourceKind],
        sourceReferences: [
          input.sourceReference,
          ...materialized.events.map((event) => `world_event:${event.id}`),
        ],
        firstObservedAtWorldTime: input.worldTime,
        lastObservedAtWorldTime: input.worldTime,
        rulesVersion: 7,
        experienceContext,
      });
      return {
        facet: materialized.record,
        facetCreated: materialized.created,
        knowledge: { ...knowledge, experienceContext },
        events: materialized.events,
      };
    });
  }
}
