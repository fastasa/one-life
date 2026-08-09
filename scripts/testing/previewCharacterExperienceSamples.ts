import { CharacterEventRecordSchema } from "../../shared/contracts/characterEvent";
import type { RoomInstance } from "../../shared/contracts/world";
import type { WorldEntityAggregate, WorldEntityDefinition } from "../../shared/contracts/worldEntity";
import { FIRST_ROOM_WORLD_ENTITY_DEFINITIONS } from "../../server/modules/simulation/entities/firstRoomWorldEntities";
import { generateCharacterEventSkeleton, projectCharacterEventObjectCandidate } from "../../server/modules/simulation/characters/events/characterEventGenerator";
import { renderCharacterExperienceContextFact } from "../../server/modules/simulation/characters/events/characterExperienceRenderer";
import { SKILL_DEFINITIONS } from "../../server/modules/simulation/characters/skillCatalog";

const lifeId = "00000000-0000-4000-8000-000000000601";
const characterId = "00000000-0000-4000-8000-000000000602";
const roomId = "00000000-0000-4000-8000-000000000603";
const worldTime = "2026-08-09T08:00:00.000Z";
const room: RoomInstance = {
  id: roomId, templateKey: "basic_room", templateVersion: 1,
  generatorKey: "orthogonal_composite_v1", generatorVersion: 1,
  parameters: { sizeLevel: 1, regularity: 100, complexity: 0, luxury: 20 },
  seed: "experience-preview-room", finishTier: "simple",
  geometry: {
    parts: [{ id: "main", xMeters: 0, yMeters: 0, widthMeters: 10, heightMeters: 10 }],
    outline: [
      { xMeters: 0, yMeters: 0 }, { xMeters: 10, yMeters: 0 },
      { xMeters: 10, yMeters: 10 }, { xMeters: 0, yMeters: 10 },
    ],
    bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 }, areaSquareMeters: 100,
  },
};
const definitions = FIRST_ROOM_WORLD_ENTITY_DEFINITIONS.filter(
  (definition): definition is WorldEntityDefinition => definition.data.kind !== "character",
);
const objects = definitions.map((definition, index) => {
  const entityId = `00000000-0000-4000-8000-${String(610 + index).padStart(12, "0")}`;
  const aggregate: WorldEntityAggregate = {
    entity: {
      id: entityId, lifeId, definitionKey: definition.key, definitionVersion: definition.version,
      instanceKey: `preview_item_${index}`, lifecycle: "active", revision: 0,
      createdAt: worldTime, updatedAt: worldTime,
    },
    definition,
    location: {
      entityId, kind: "in_space", spaceId: roomId, parentEntityId: null, relation: null, slotKey: null,
      position: { xMeters: 1 + index, yMeters: 2 }, elevationMeters: 0, rotationDegrees: 0,
      relativeTransform: null, locationVersion: 0, updatedAt: worldTime,
    },
    componentStates: [],
  };
  const projected = projectCharacterEventObjectCandidate(aggregate);
  if (!projected) throw new Error(`物件没有进入经历候选：${definition.key}`);
  return projected;
});

const samples = new Map<string, string>();
for (let index = 0; index < 2000 && samples.size < 60; index += 1) {
  const generated = generateCharacterEventSkeleton({
    lifeId, subjectCharacterId: characterId, eventKey: "personal_history.event_01",
    characterSeed: `preview-${index}`, birthAt: "1985-04-03T08:00:00.000Z", worldTime,
    locations: [{ room, roomDisplayName: "基础房间", objects }], preferredRoomId: roomId,
    basisFacetKeys: ["appearance.base"],
    basisDomainWeights: [
      { key: "activity.manual_labor", weight: 1 },
      { key: "activity.knowledge_work", weight: 0.75 },
      { key: "activity.precision_work", weight: 0.5 },
    ],
    skillLevels: SKILL_DEFINITIONS.map((skill, skillIndex) => ({ skillKey: skill.key, level: 4 + skillIndex % 13 })),
    existingSignatureCounts: new Map(),
  });
  if (samples.has(generated.skeleton.actionRootKey)) continue;
  const record = CharacterEventRecordSchema.parse({
    id: generated.id, lifeId, subjectCharacterId: characterId, eventKey: generated.eventKey,
    skeleton: generated.skeleton, generatorVersion: "character-event-v4.0", subSeed: generated.subSeed,
    signature: generated.signature,
    startedAtWorldTime: generated.skeleton.occurredAtWorldTime,
    endedAtWorldTime: generated.skeleton.occurredAtWorldTime,
    rulesVersion: 5, createdAt: worldTime, updatedAt: worldTime,
  });
  samples.set(generated.skeleton.actionRootKey, renderCharacterExperienceContextFact({
    event: record, targetName: "测试人物", observedAtWorldTime: worldTime,
  }).text);
}

console.log(JSON.stringify({ sampledActions: samples.size, samples: Object.fromEntries(samples) }, null, 2));
