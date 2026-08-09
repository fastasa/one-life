import {
  CharacterExperienceContextSchema,
  CharacterExperienceFacetPayloadSchema,
  characterEventObjectReferences,
  type CharacterEventObjectReference,
  type CharacterEventRecord,
  type CharacterExperienceContext,
  type CharacterExperienceReference,
} from "../../../../../shared/contracts/characterEvent";
import type { RoomInstance } from "../../../../../shared/contracts/world";
import type { WorldEntityAggregate, WorldEntityDefinition } from "../../../../../shared/contracts/worldEntity";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { renderFirstRoomWorldEntityFact } from "../../entities/firstRoomWorldEntities";
import { WorldEntityRepository } from "../../entities/repositories/worldEntityRepository";
import { CharacterFacetRepository } from "../repositories/characterFacetRepository";
import { WorldEventRepository } from "../repositories/worldEventRepository";
import { RoomRepository } from "../../world/repositories/roomRepository";
import {
  CHARACTER_EXPERIENCE_RENDERER_VERSION,
  renderCharacterExperienceContextFact,
} from "./characterExperienceRenderer";

const finishLabel: Readonly<Record<RoomInstance["finishTier"], string>> = {
  bare: "简陋",
  simple: "朴素",
  comfortable: "舒适",
  luxurious: "精致",
  opulent: "华美",
};

const safeObservableFact = (contentKey: string) => {
  try {
    return renderFirstRoomWorldEntityFact(contentKey);
  } catch {
    // 世界包若尚未登记中文观察投影，就只使用定义中的轮廓与颜色；不能伪造详情。
    return null;
  }
};

const placeReference = (event: CharacterEventRecord, room: RoomInstance | null): CharacterExperienceReference => ({
  referenceKey: `place:${event.skeleton.place.roomId}`,
  kind: "place",
  displayName: event.skeleton.place.displayName,
  subtitle: room ? "地点实例" : "历史地点引用",
  facts: room ? [
    `室内面积约 ${Math.round(room.geometry.areaSquareMeters)} 平方米`,
    `整体陈设与用料显得${finishLabel[room.finishTier]}`,
  ] : ["这段经历只保留了当时的地点引用；当前地点实例已不在可读范围内"],
  objectKey: null,
  referenceMode: null,
});

const objectReference = (
  object: CharacterEventObjectReference,
  definition: WorldEntityDefinition | null,
  aggregate: WorldEntityAggregate | null,
): CharacterExperienceReference | null => {
  const observable = definition?.data.kind !== "character" ? definition?.data.components.observable : null;
  const observableFacts = observable?.facts
    .filter((fact) => fact.conditionKeys.length === 0)
    .map((fact) => safeObservableFact(fact.contentKey))
    .filter((fact): fact is string => fact !== null) ?? [];
  return {
    referenceKey: object.referenceMode === "entity_instance"
      ? `object-instance:${object.entityId}`
      : `object-kind:${object.definitionKey}@${object.definitionVersion}`,
    kind: "object",
    displayName: object.displayName,
    subtitle: object.referenceMode === "entity_instance" ? "物品实例" : "物品种类（不是当前地图上的那一件）",
    facts: [
      ...(observable ? [`可观察外形：${observable.silhouette}`, `可观察颜色：${observable.dominantColors.join("、")}`] : []),
      ...observableFacts,
    ].filter((fact, index, values) => values.indexOf(fact) === index).slice(0, 12),
    objectKey: object.referenceMode === "entity_instance" && aggregate?.entity.id === object.entityId
      ? aggregate.entity.instanceKey
      : null,
    referenceMode: object.referenceMode,
  };
};

const participantReference = (
  participant: NonNullable<CharacterEventRecord["skeleton"]["participantReferences"]>[number],
): CharacterExperienceReference => {
  const roleLabels: Readonly<Record<typeof participant.role, string>> = {
    counterparty: "往来对象",
    helper: "协助者",
    witness: "在场见证者",
    instructor: "指点者",
    learner: "学习者",
    companion: "同行者",
    recipient: "接收者",
    owner: "物主",
    opponent: "冲突对象",
    protected_person: "受保护者",
    rescued_person: "受救助者",
  };
  return {
  referenceKey: `character:${participant.characterId}`,
  kind: "character",
  displayName: participant.displayName,
  subtitle: `事件参与者 · ${roleLabels[participant.role]}`,
  facts: ["这名人物作为同一冻结事件中的参与者被引用；除此之外不据此补写关系或个人资料"],
  objectKey: null,
  referenceMode: null,
  };
};

export const buildCharacterExperienceContext = (input: {
  events: readonly CharacterEventRecord[];
  targetName: string;
  observedAtWorldTime: string;
  rooms: readonly RoomInstance[];
  aggregates: readonly WorldEntityAggregate[];
  definitions: ReadonlyMap<string, WorldEntityDefinition>;
}): CharacterExperienceContext => {
  const roomsById = new Map(input.rooms.map((room) => [room.id, room]));
  const aggregatesById = new Map(input.aggregates.map((aggregate) => [aggregate.entity.id, aggregate]));
  const references = new Map<string, CharacterExperienceReference>();
  const facts = input.events.map((event) => {
    const place = placeReference(event, roomsById.get(event.skeleton.place.roomId) ?? null);
    references.set(place.referenceKey, place);
    for (const object of characterEventObjectReferences(event.skeleton)) {
      const definition = input.definitions.get(`${object.definitionKey}@${object.definitionVersion}`) ?? null;
      const reference = objectReference(object, definition, aggregatesById.get(object.basisEntityId) ?? null);
      if (reference) references.set(reference.referenceKey, reference);
    }
    for (const participant of event.skeleton.participantReferences) {
      const reference = participantReference(participant);
      references.set(reference.referenceKey, reference);
    }
    return renderCharacterExperienceContextFact({
      event,
      targetName: input.targetName,
      observedAtWorldTime: input.observedAtWorldTime,
    });
  });
  return CharacterExperienceContextSchema.parse({
    rendererVersion: CHARACTER_EXPERIENCE_RENDERER_VERSION,
    facts,
    references: [...references.values()],
  });
};

export const loadCharacterExperienceContext = async (input: {
  database: DatabaseSession;
  lifeId: string;
  characterId: string;
  targetName: string;
  observedAtWorldTime: string;
  eventIds?: readonly string[];
}): Promise<CharacterExperienceContext | null> => {
  let eventIds = input.eventIds;
  if (!eventIds) {
    const facet = await new CharacterFacetRepository(input.database).find(input.characterId, "experience.known_events");
    const payload = CharacterExperienceFacetPayloadSchema.safeParse(facet?.payload);
    if (!payload.success) return null;
    eventIds = payload.data.eventIds;
  }
  const events = await new WorldEventRepository(input.database).findManyByIds(eventIds);
  if (events.length !== eventIds.length) throw new Error(`人物 ${input.characterId} 的冻结经历引用不完整`);
  const worldEntities = new WorldEntityRepository(input.database);
  const definitions = new Map<string, WorldEntityDefinition>();
  for (const event of events) {
    for (const object of characterEventObjectReferences(event.skeleton)) {
      const key = `${object.definitionKey}@${object.definitionVersion}`;
      if (definitions.has(key)) continue;
      const definition = await worldEntities.findDefinition(object.definitionKey, object.definitionVersion);
      if (definition) definitions.set(key, definition);
    }
  }
  return buildCharacterExperienceContext({
    events,
    targetName: input.targetName,
    observedAtWorldTime: input.observedAtWorldTime,
    rooms: await new RoomRepository(input.database).findAllInLife(input.lifeId),
    aggregates: await worldEntities.findByLifeId(input.lifeId),
    definitions,
  });
};
