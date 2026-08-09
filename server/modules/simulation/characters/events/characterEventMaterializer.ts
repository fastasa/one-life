import {
  GenerationDomainKeySchema,
  type GenerationDomainKey,
} from "../../../../../shared/contracts/characterGeneration";
import {
  CharacterEventSemanticSignalSchema,
  CharacterExperienceFacetPayloadSchema,
  characterEventObjectReferences,
  type CharacterEventRecord,
  type CharacterEventSemanticSignal,
} from "../../../../../shared/contracts/characterEvent";
import type { WorldEntityAggregate } from "../../../../../shared/contracts/worldEntity";
import type { AppDatabase, DatabaseSession } from "../../../../infrastructure/db/client";
import { WorldEntityRepository } from "../../entities/repositories/worldEntityRepository";
import { CharacterFacetMaterializer } from "../generation/characterFacetMaterializer";
import {
  aggregateProgressiveFacetBasis,
  createProgressiveFacetBasisSource,
} from "../generation/progressiveFacetGeneration";
import { SeededRandom } from "../generation/seededRandom";
import { CharacterFacetRepository } from "../repositories/characterFacetRepository";
import { CharacterGenerationRepository } from "../repositories/characterGenerationRepository";
import { CharacterRepository } from "../repositories/characterRepository";
import { CharacterSpatialRepository } from "../repositories/characterSpatialRepository";
import { CharacterStateRepository } from "../repositories/characterStateRepository";
import { WorldEventRepository } from "../repositories/worldEventRepository";
import { getRoomTemplate } from "../../world/roomTemplateCatalog";
import { RoomRepository } from "../../world/repositories/roomRepository";
import {
  CHARACTER_EVENT_GENERATOR_VERSION,
  CHARACTER_EXPERIENCE_EVENT_KEY_PREFIX,
  CharacterEventCandidateExhaustedError,
  generateCharacterEventSkeleton,
  projectCharacterEventObjectCandidate,
} from "./characterEventGenerator";
import { renderCharacterExperienceFacts } from "./characterExperienceRenderer";
import { WorldEventCommandService } from "../../../../application/simulation/worldEventCommandService";

const EXPERIENCE_FACET_KEY = "experience.known_events" as const;

const activeObjectsInRoom = (
  aggregates: readonly WorldEntityAggregate[],
  roomId: string,
) => {
  const byId = new Map(aggregates.map((aggregate) => [aggregate.entity.id, aggregate]));
  const belongsToRoom = (entityId: string) => {
    const visited = new Set<string>();
    let current = byId.get(entityId);
    while (current?.location.kind === "in_entity") {
      if (visited.has(current.entity.id)) throw new Error(`世界实体位置父链形成环：${entityId}`);
      visited.add(current.entity.id);
      current = byId.get(current.location.parentEntityId);
    }
    return current?.location.kind === "in_space" && current.location.spaceId === roomId;
  };
  return aggregates
    .filter((aggregate) => belongsToRoom(aggregate.entity.id))
    .flatMap((aggregate) => {
      const projected = projectCharacterEventObjectCandidate(aggregate);
      return projected ? [projected] : [];
    });
};

const mergeSemanticSignals = (events: readonly CharacterEventRecord[]): CharacterEventSemanticSignal[] => {
  const weights = new Map<string, number>();
  for (const event of events) {
    for (const signal of event.skeleton.semanticSignals) {
      const parsed = CharacterEventSemanticSignalSchema.parse(signal);
      weights.set(parsed.key, Math.min(1, (weights.get(parsed.key) ?? 0) + parsed.weight / events.length));
    }
  }
  return [...weights.entries()]
    .map(([key, weight]) => ({ key, weight }))
    .sort((left, right) => right.weight - left.weight || left.key.localeCompare(right.key))
    .slice(0, 48);
};

const eventDomainWeights = (events: readonly CharacterEventRecord[]) => {
  const weights = new Map<GenerationDomainKey, number>();
  for (const event of events) {
    for (const signal of event.skeleton.semanticSignals) {
      const parsed = GenerationDomainKeySchema.safeParse(signal.key);
      if (!parsed.success) continue;
      weights.set(parsed.data, Math.min(1, (weights.get(parsed.data) ?? 0) + signal.weight / events.length));
    }
  }
  return [...weights.entries()]
    .map(([key, weight]) => ({ key, weight }))
    .sort((left, right) => right.weight - left.weight || left.key.localeCompare(right.key));
};

const experienceEventKey = (index: number) =>
  `${CHARACTER_EXPERIENCE_EVENT_KEY_PREFIX}${String(index + 1).padStart(2, "0")}`;

export class CharacterEventMaterializer {
  public constructor(private readonly database: AppDatabase | DatabaseSession) {}

  public async ensureExperienceEvents(input: {
    lifeId: string;
    characterId: string;
    worldTime: string;
  }): Promise<{ events: CharacterEventRecord[]; created: boolean }> {
    const eventRepository = new WorldEventRepository(this.database);
    const character = await new CharacterRepository(this.database)
      .findByIdInLife(input.characterId, input.lifeId);
    if (!character) throw new Error("没有找到需要生成人物经历的角色");
    if (character.creationMode !== "random_generated" || !character.generationSeed) {
      throw new Error("非随机人物的经历必须由作者或真实世界事件明确提交，不能自动猜测");
    }

    const desiredCount = new SeededRandom(
      `${CHARACTER_EVENT_GENERATOR_VERSION}|${character.generationSeed}|experience-count`,
    ).integer(3, 5);
    const storedEvents = (await eventRepository.listBySubject(input.characterId))
      .filter((event) => event.eventKey.startsWith(CHARACTER_EXPERIENCE_EVENT_KEY_PREFIX));
    const byKey = new Map(storedEvents.map((event) => [event.eventKey, event]));
    const selectedEvents: CharacterEventRecord[] = [];
    const excludedSignatures = new Set<string>();
    const usedActionRootKeys = new Set<string>();
    const usedObjectDefinitionKeys = new Set<string>();
    let created = false;

    const state = (await new CharacterStateRepository(this.database)
      .findByCharacterIds([input.characterId])).get(input.characterId);
    const facetRepository = new CharacterFacetRepository(this.database);
    const facets = await facetRepository.findByCharacterIds([input.characterId]);
    const basisSources = new CharacterFacetMaterializer(this.database).buildProgressiveBasisSources({
      appearance: state?.profile.appearance?.version === 2 ? state.profile.appearance : null,
      facets,
      targetFacetKey: EXPERIENCE_FACET_KEY,
    });
    const anchor = await new CharacterGenerationRepository(this.database).findAnchor(input.characterId);
    const commandSource = anchor ? createProgressiveFacetBasisSource({
      facetKey: "creation.command",
      generatorVersion: character.generatorVersion ?? "character-draft-v1",
      componentKeys: [],
      domainWeights: anchor.commandConstraints.anchorDomainKeys.map((key) => ({ key, weight: 1 })),
    }) : null;
    if (commandSource) basisSources.push(commandSource);
    const basis = aggregateProgressiveFacetBasis(basisSources);

    const spatial = await new CharacterSpatialRepository(this.database).findByCharacterId(input.characterId);
    const rooms = await new RoomRepository(this.database).findAllInLife(input.lifeId);
    if (rooms.length === 0) throw new Error("当前人生没有可供人物经历引用的真实地点");
    if (spatial && !rooms.some((room) => room.id === spatial.roomId)) {
      throw new Error("人物当前位置引用了不属于当前人生的房间");
    }
    const worldEntities = await new WorldEntityRepository(this.database).findByLifeId(input.lifeId);
    const locations = rooms.map((room) => ({
      room,
      roomDisplayName: getRoomTemplate(room.templateKey).displayName,
      objects: activeObjectsInRoom(worldEntities, room.id),
    }));
    const signatureCounts = await eventRepository.signatureCounts(input.lifeId);
    const entityActionCounts = await eventRepository.entityActionCounts(
      locations.flatMap((location) => location.objects.map((object) => object.aggregate.entity.id)),
    );

    for (let index = 0; index < desiredCount; index += 1) {
      const eventKey = experienceEventKey(index);
      const stored = byKey.get(eventKey);
      if (stored) {
        if (excludedSignatures.has(stored.signature)) {
          throw new Error(`人物已有重复经历骨架：${stored.eventKey}`);
        }
        selectedEvents.push(stored);
        excludedSignatures.add(stored.signature);
        usedActionRootKeys.add(stored.skeleton.actionRootKey);
        for (const object of characterEventObjectReferences(stored.skeleton)) {
          usedObjectDefinitionKeys.add(object.definitionKey);
        }
        continue;
      }
      try {
        const generated = generateCharacterEventSkeleton({
          lifeId: input.lifeId,
          subjectCharacterId: character.id,
          eventKey,
          characterSeed: character.generationSeed,
          birthAt: character.birthAt,
          worldTime: input.worldTime,
          locations,
          ...(spatial ? { preferredRoomId: spatial.roomId } : {}),
          basisFacetKeys: basis.basisFacetKeys,
          basisDomainWeights: basis.domainWeights,
          skillLevels: state?.skills.map((skill) => ({ skillKey: skill.skillKey, level: skill.level })) ?? [],
          existingSignatureCounts: signatureCounts,
          existingEntityActionCounts: entityActionCounts,
          excludedSignatures,
          usedActionRootKeys,
          usedObjectDefinitionKeys,
        });
        // 候选尚未写入时先查同一物件的历史。事务级人生锁保证查询和随后提交之间没有竞态。
        const materialized = await new WorldEventCommandService(this.database).recordGeneratedCharacterEvent({
          ...generated,
          lifeId: input.lifeId,
          subjectCharacterId: input.characterId,
          generatorVersion: CHARACTER_EVENT_GENERATOR_VERSION,
          rulesVersion: 5,
          actorDisplayName: character.name,
        });
        if (excludedSignatures.has(materialized.record.signature)) {
          throw new Error(`人物并发生成了重复经历骨架：${materialized.record.eventKey}`);
        }
        selectedEvents.push(materialized.record);
        excludedSignatures.add(materialized.record.signature);
        usedActionRootKeys.add(materialized.record.skeleton.actionRootKey);
        for (const object of characterEventObjectReferences(materialized.record.skeleton)) {
          usedObjectDefinitionKeys.add(object.definitionKey);
        }
        signatureCounts.set(
          materialized.record.signature,
          (signatureCounts.get(materialized.record.signature) ?? 0) + (materialized.created ? 1 : 0),
        );
        if (materialized.created) {
          for (const object of characterEventObjectReferences(materialized.record.skeleton)) {
            if (object.referenceMode !== "entity_instance" || !object.entityId) continue;
            const countKey = `${object.entityId}|${materialized.record.skeleton.actionRootKey}`;
            entityActionCounts.set(countKey, (entityActionCounts.get(countKey) ?? 0) + 1);
          }
        }
        created ||= materialized.created;
      } catch (error) {
        if (error instanceof CharacterEventCandidateExhaustedError && selectedEvents.length >= 3) break;
        throw error;
      }
    }
    if (selectedEvents.length < 3) throw new Error("当前世界不足以组成三条互不重复的人物经历");
    return { events: selectedEvents, created };
  }

  private async materializeExperienceFacetInSession(input: {
    lifeId: string;
    characterId: string;
    worldTime: string;
    materializedBy: "simulation" | "developer" | "migration" | "authored_anchor";
  }) {
    const facetRepository = new CharacterFacetRepository(this.database);
    const existing = await facetRepository.find(input.characterId, EXPERIENCE_FACET_KEY);
    if (existing) {
      const payload = CharacterExperienceFacetPayloadSchema.parse(existing.payload);
      const eventRepository = new WorldEventRepository(this.database);
      const events = await eventRepository.findManyByIds(payload.eventIds);
      if (events.length !== payload.eventIds.length) throw new Error("人物经历分面引用了不存在的冻结事件");
      return { record: existing, created: false, events };
    }

    const character = await new CharacterRepository(this.database)
      .findByIdInLife(input.characterId, input.lifeId);
    if (!character) throw new Error("没有找到需要生成人物经历的角色");
    const ensured = await this.ensureExperienceEvents(input);
    const eventIds = ensured.events.map((event) => event.id);
    const domains = eventDomainWeights(ensured.events);
    const payload = CharacterExperienceFacetPayloadSchema.parse({
      status: "materialized",
      eventIds,
      semanticSignals: mergeSemanticSignals(ensured.events),
      domainWeights: domains,
      generationReceipt: {
        basisFacetKeys: [...new Set(ensured.events.flatMap((event) => event.skeleton.characterBasis.facetKeys))].sort(),
        basisDomainWeights: ensured.events[0]?.skeleton.characterBasis.domainWeights ?? [],
        worldSnapshotHashes: [...new Set(ensured.events.map((event) => event.skeleton.worldBasis.snapshotHash))],
      },
      summaryFacts: renderCharacterExperienceFacts({
        events: ensured.events,
        targetName: character.name,
        observedAtWorldTime: input.worldTime,
      }),
      narrativeExpansion: { status: "not_requested", contractVersion: 1, sourceEventIds: eventIds },
    });
    const basisComponentKeys = [...new Set(ensured.events.flatMap((event) => [
      `event.action.${event.skeleton.actionRootKey}`,
      ...characterEventObjectReferences(event.skeleton).map((object) => `event.object.${object.definitionKey}`),
    ]))];
    const materialized = await facetRepository.materialize({
      characterId: input.characterId,
      facetKey: EXPERIENCE_FACET_KEY,
      payload,
      generatorVersion: CHARACTER_EVENT_GENERATOR_VERSION,
      subSeed: `${character.generationSeed}|${EXPERIENCE_FACET_KEY}`,
      basisComponentKeys,
      basisDomainKeys: domains.map((entry) => entry.key),
      materializedBy: input.materializedBy,
      materializedAtWorldTime: input.worldTime,
    });
    return { record: materialized.record, created: materialized.created, events: ensured.events };
  }

  public async materializeExperienceFacet(input: {
    lifeId: string;
    characterId: string;
    worldTime: string;
    materializedBy: "simulation" | "developer" | "migration" | "authored_anchor";
  }) {
    if ("transaction" in this.database) {
      return this.database.transaction(async (session) => {
        const repository = new WorldEventRepository(session);
        await repository.lockLifeGraph(input.lifeId);
        return new CharacterEventMaterializer(session).materializeExperienceFacetInSession(input);
      });
    }
    return this.materializeExperienceFacetInSession(input);
  }
}
