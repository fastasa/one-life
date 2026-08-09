import { createHash } from "node:crypto";

import {
  CharacterEventSkeletonSchema,
  CharacterEventSemanticSignalSchema,
  type CharacterEventObjectReference,
  type CharacterEventParticipantReference,
  type CharacterEventSemanticSignal,
  type CharacterEventSkeleton,
} from "../../../../../shared/contracts/characterEvent";
import type { GenerationDomainKey } from "../../../../../shared/contracts/characterGeneration";
import type { RoomInstance } from "../../../../../shared/contracts/world";
import type { WorldEntityAggregate, WorldEntityActionKey } from "../../../../../shared/contracts/worldEntity";
import { worldEntityDefinitionFitsContainerSlot } from "../../entities/containerCapacity";
import { SeededRandom, stableUuidFromSeed } from "../generation/seededRandom";
import {
  resolveCharacterEventActions,
  type CharacterEventActionPack,
  type CharacterEventActionDefinition,
  type CharacterEventObjectSlotDefinition,
} from "./characterEventActionCatalog";
import { selectCharacterEventPredicateSet } from "./characterEventPredicateCatalog";

export const CHARACTER_EVENT_GENERATOR_VERSION = "character-event-v4.0";
export const CHARACTER_EXPERIENCE_EVENT_KEY_PREFIX = "personal_history.event_";

export class CharacterEventCandidateExhaustedError extends Error {
  public constructor() {
    super("当前世界没有更多互不重复的人物经历候选");
  }
}

export type CharacterEventObjectCandidate = {
  aggregate: WorldEntityAggregate;
  semanticSignals: CharacterEventSemanticSignal[];
  affordanceKeys: WorldEntityActionKey[];
};

type ObjectBinding = {
  slot: CharacterEventObjectSlotDefinition;
  object: CharacterEventObjectCandidate;
};

type EventCandidate = {
  action: CharacterEventActionDefinition;
  location: {
    room: RoomInstance;
    roomDisplayName: string;
    objects: readonly CharacterEventObjectCandidate[];
  };
  objectBindings: readonly ObjectBinding[];
  participants: readonly CharacterEventParticipantReference[];
  signature: string;
  weight: number;
};

const mergeSignals = (
  ...groups: ReadonlyArray<readonly CharacterEventSemanticSignal[]>
): CharacterEventSemanticSignal[] => {
  const byKey = new Map<string, number>();
  for (const signal of groups.flat()) {
    const parsed = CharacterEventSemanticSignalSchema.parse(signal);
    byKey.set(parsed.key, Math.min(1, (byKey.get(parsed.key) ?? 0) + parsed.weight));
  }
  return [...byKey.entries()]
    .map(([key, weight]) => ({ key, weight }))
    .sort((first, second) => second.weight - first.weight || first.key.localeCompare(second.key));
};

const tagSignals = (tags: readonly string[]): CharacterEventSemanticSignal[] => tags.flatMap((tag) => {
  const signals: CharacterEventSemanticSignal[] = [{ key: `object.${tag}`, weight: 1 }];
  if (tag.includes("readable") || tag.includes("paper")) {
    signals.push({ key: "object.readable", weight: 1 }, { key: "object.paper", weight: 1 });
  }
  if (tag === "storage") signals.push({ key: "object.storage", weight: 1 });
  if (tag === "container") signals.push({ key: "object.container", weight: 1 });
  if (tag === "valuable") signals.push({ key: "resource.valuable", weight: 1 });
  if (tag === "movable") signals.push({ key: "object.movable", weight: 1 });
  if (tag === "mechanism") signals.push({ key: "object.mechanism", weight: 1 });
  if (tag === "world_object") signals.push({ key: "object.world_object", weight: 1 });
  return signals;
});

const typeSignals = (typeKey: string): CharacterEventSemanticSignal[] => {
  const segments = typeKey.split(".");
  const signals = segments.map((segment) => ({ key: `object.${segment}`, weight: 1 }));
  if (typeKey.includes("paper")) signals.push({ key: "object.paper", weight: 1 });
  if (typeKey.startsWith("clothing.")) {
    signals.push({ key: "object.clothing", weight: 1 }, { key: "object.textile", weight: 1 });
  }
  if (typeKey.includes("canvas")) signals.push({ key: "object.textile", weight: 1 });
  if (typeKey.includes("jewelry")) signals.push({ key: "object.jewelry", weight: 1 });
  return signals;
};

export const projectCharacterEventObjectCandidate = (
  aggregate: WorldEntityAggregate,
): CharacterEventObjectCandidate | null => {
  if (aggregate.definition.data.kind === "character") return null;
  const data = aggregate.definition.data;
  const affordanceKeys = data.components.affordance?.actionKeys ?? [];
  const observableTags = data.components.observable?.tags ?? [];
  const semanticSignals = mergeSignals(
    [
      { key: `object.${data.kind}`, weight: 1 },
      { key: "object.world_object", weight: 1 },
    ],
    typeSignals(data.typeKey),
    tagSignals(observableTags),
    affordanceKeys.map((key) => ({ key: `affordance.${key}`, weight: 1 })),
    data.components.physical?.movable ? [{ key: "object.movable", weight: 1 }] : [],
    data.components.physical && data.components.physical.massKilograms >= 10
      ? [{ key: "object.heavy", weight: 1 }]
      : [],
    data.components.physical && data.components.physical.massKilograms <= 1
      ? [{ key: "object.lightweight", weight: 1 }]
      : [],
    data.components.physical?.gripMode === "two_hands" ? [{ key: "object.two_handed", weight: 1 }] : [],
    data.components.openable ? [{ key: "object.openable", weight: 1 }] : [],
    data.components.container ? [{ key: "object.container", weight: 1 }, { key: "object.storage", weight: 1 }] : [],
    data.components.wearable ? [{ key: "object.wearable", weight: 1 }] : [],
  );
  return { aggregate, semanticSignals, affordanceKeys: [...affordanceKeys] };
};

const objectMatches = (
  objectSlot: CharacterEventObjectSlotDefinition,
  object: CharacterEventObjectCandidate,
) => {
  const signalKeys = new Set(object.semanticSignals.map((signal) => signal.key));
  const anySemanticMatch = objectSlot.requiredAnySemanticKeys.length === 0
    || objectSlot.requiredAnySemanticKeys.some((key) => signalKeys.has(key));
  const allSemanticMatch = objectSlot.requiredAllSemanticKeys.every((key) => signalKeys.has(key));
  const excludedSemanticMatch = objectSlot.excludedAnySemanticKeys.some((key) => signalKeys.has(key));
  const affordanceMatch = objectSlot.requiredAnyAffordanceKeys.length === 0
    || objectSlot.requiredAnyAffordanceKeys.some((key) => object.affordanceKeys.includes(key));
  return anySemanticMatch && allSemanticMatch && !excludedSemanticMatch && affordanceMatch;
};

const objectFitsContainer = (
  content: CharacterEventObjectCandidate,
  container: CharacterEventObjectCandidate,
) => container.aggregate.definition.data.kind !== "character"
  && (container.aggregate.definition.data.components.container?.slots ?? []).some((containerSlot) =>
    worldEntityDefinitionFitsContainerSlot(content.aggregate.definition, containerSlot));

const objectBindingCombinations = (
  objectSlots: readonly CharacterEventObjectSlotDefinition[],
  objects: readonly CharacterEventObjectCandidate[],
): ObjectBinding[][] => {
  const combinations: ObjectBinding[][] = [];
  const visit = (index: number, bindings: ObjectBinding[], usedEntityIds: Set<string>) => {
    const objectSlot = objectSlots[index];
    if (!objectSlot) {
      combinations.push([...bindings]);
      return;
    }
    if (objectSlot.requirement === "optional") visit(index + 1, bindings, usedEntityIds);
    for (const object of objects) {
      if (usedEntityIds.has(object.aggregate.entity.id) || !objectMatches(objectSlot, object)) continue;
      if (objectSlot.sameTypeAsRole) {
        const relatedBinding = bindings.find((binding) => binding.slot.role === objectSlot.sameTypeAsRole);
        if (!relatedBinding || relatedBinding.object.aggregate.definition.data.typeKey !== object.aggregate.definition.data.typeKey) {
          continue;
        }
      }
      if (objectSlot.containsRole) {
        const contentBinding = bindings.find((binding) => binding.slot.role === objectSlot.containsRole);
        if (!contentBinding || !objectFitsContainer(contentBinding.object, object)) continue;
      }
      usedEntityIds.add(object.aggregate.entity.id);
      bindings.push({ slot: objectSlot, object });
      visit(index + 1, bindings, usedEntityIds);
      bindings.pop();
      usedEntityIds.delete(object.aggregate.entity.id);
    }
  };
  visit(0, [], new Set());
  return combinations;
};

const placeSignals = (room: RoomInstance): CharacterEventSemanticSignal[] => [
  { key: `place.template.${room.templateKey}`, weight: 1 },
  { key: "place.indoor", weight: 1 },
  { key: "place.habitable", weight: 1 },
  { key: `place.finish.${room.finishTier}`, weight: 1 },
];

const placeMatches = (action: CharacterEventActionDefinition, room: RoomInstance) => {
  if (action.requiredAnyPlaceSemanticKeys.length === 0) return true;
  const keys = new Set(placeSignals(room).map((signal) => signal.key));
  return action.requiredAnyPlaceSemanticKeys.some((key) => keys.has(key));
};

const actionAffinity = (
  action: CharacterEventActionDefinition,
  basisDomainWeights: readonly { key: GenerationDomainKey; weight: number }[],
  skillLevels: readonly { skillKey: string; level: number }[],
) => {
  const basis = new Map(basisDomainWeights.map((signal) => [signal.key, signal.weight]));
  const domainAffinity = action.domainSignals.reduce(
    (sum, signal) => sum + (basis.get(signal.key) ?? 0) * signal.weight,
    0,
  );
  const skills = new Map(skillLevels.map((skill) => [skill.skillKey, skill.level]));
  const skillAffinity = action.relatedSkillKeys.reduce(
    (maximum, skillKey) => Math.max(maximum, (skills.get(skillKey) ?? 0) / 20),
    0,
  );
  return { domainAffinity, skillAffinity };
};

const eventSignature = (
  action: CharacterEventActionDefinition,
  room: RoomInstance,
  objectBindings: readonly ObjectBinding[],
  participants: readonly CharacterEventParticipantReference[],
) => [
  action.packKey,
  action.key,
  room.templateKey,
  ...objectBindings.map((binding) => `${binding.slot.role}:${binding.object.aggregate.definition.key}`),
  ...participants.map((participant) => `${participant.role}:${participant.characterId}`),
].join("|");

const worldSnapshotHash = (
  room: RoomInstance,
  objects: readonly CharacterEventObjectCandidate[],
) => createHash("sha256").update(JSON.stringify({
  room: { id: room.id, templateKey: room.templateKey, templateVersion: room.templateVersion },
  objects: objects.map((object) => ({
    id: object.aggregate.entity.id,
    definitionKey: object.aggregate.definition.key,
    definitionVersion: object.aggregate.definition.version,
    lifecycle: object.aggregate.entity.lifecycle,
    location: object.aggregate.location,
  })).sort((first, second) => first.id.localeCompare(second.id)),
})).digest("hex");

const occurredAt = (
  birthAt: string,
  worldTime: string,
  minimumAgeYears: number,
  random: SeededRandom,
) => {
  const worldMilliseconds = new Date(worldTime).getTime();
  const birthMilliseconds = new Date(birthAt).getTime();
  const earliestAllowedMilliseconds = birthMilliseconds + minimumAgeYears * 31_556_952_000;
  const maximumDaysAgo = Math.max(1, Math.min(
    18_250,
    Math.floor((worldMilliseconds - earliestAllowedMilliseconds) / 86_400_000),
  ));
  const minimumDaysAgo = Math.min(2, maximumDaysAgo);
  const daysAgo = random.integer(minimumDaysAgo, maximumDaysAgo);
  const hourOffset = random.integer(0, 23) * 3_600_000;
  return new Date(worldMilliseconds - daysAgo * 86_400_000 - hourOffset).toISOString();
};

const objectReference = (binding: ObjectBinding): CharacterEventObjectReference => {
  const objectData = binding.object.aggregate.definition.data;
  if (objectData.kind === "character") throw new Error("人物不能作为物件角色写入人物经历");
  return {
    referenceMode: binding.slot.referenceMode,
    basisEntityId: binding.object.aggregate.entity.id,
    entityId: binding.slot.referenceMode === "entity_instance" ? binding.object.aggregate.entity.id : null,
    definitionKey: binding.object.aggregate.definition.key,
    definitionVersion: binding.object.aggregate.definition.version,
    typeKey: objectData.typeKey,
    displayName: objectData.displayName,
    kind: objectData.kind,
    eventRole: binding.slot.role,
    semanticSignals: binding.object.semanticSignals,
  };
};

export const generateCharacterEventSkeleton = (input: {
  lifeId: string;
  subjectCharacterId: string;
  eventKey: string;
  characterSeed: string;
  birthAt: string;
  worldTime: string;
  locations: readonly {
    room: RoomInstance;
    roomDisplayName: string;
    objects: readonly CharacterEventObjectCandidate[];
  }[];
  preferredRoomId?: string;
  basisFacetKeys: readonly string[];
  basisDomainWeights: readonly { key: GenerationDomainKey; weight: number }[];
  skillLevels?: readonly { skillKey: string; level: number }[];
  actionPacks?: readonly CharacterEventActionPack[];
  /** 只用于受控作者入口和语义验证；普通随机经历不传，由完整兼容目录选取。 */
  allowedActionRootKeys?: ReadonlySet<string>;
  existingSignatureCounts: ReadonlyMap<string, number>;
  /** 生成前从物件反向索引读到的“实例 + 动作”历史数量。 */
  existingEntityActionCounts?: ReadonlyMap<string, number>;
  excludedSignatures?: ReadonlySet<string>;
  usedActionRootKeys?: ReadonlySet<string>;
  usedObjectDefinitionKeys?: ReadonlySet<string>;
}): {
  id: string;
  eventKey: string;
  skeleton: CharacterEventSkeleton;
  subSeed: string;
  signature: string;
} => {
  const subSeed = `${input.characterSeed}|${input.eventKey}`;
  const random = new SeededRandom(`${CHARACTER_EVENT_GENERATOR_VERSION}|${subSeed}`);
  const candidates: EventCandidate[] = [];
  for (const location of input.locations) {
    for (const actionDefinition of resolveCharacterEventActions(input.actionPacks)) {
      if (input.allowedActionRootKeys && !input.allowedActionRootKeys.has(actionDefinition.key)) continue;
      if (actionDefinition.generationMode !== "automatic" || !placeMatches(actionDefinition, location.room)) continue;
      const currentAgeYears = (new Date(input.worldTime).getTime() - new Date(input.birthAt).getTime()) / 31_556_952_000;
      if (currentAgeYears < actionDefinition.minimumAgeYears) continue;
      const combinations = objectBindingCombinations(actionDefinition.objectSlots, location.objects);
      for (const objectBindings of combinations) {
        const participants: CharacterEventParticipantReference[] = [];
        if (actionDefinition.participantRole) continue;
        const entityHistoryCount = objectBindings.reduce(
          (count, binding) => count + (input.existingEntityActionCounts?.get(
            `${binding.object.aggregate.entity.id}|${actionDefinition.key}`,
          ) ?? 0),
          0,
        );
        if (actionDefinition.entityHistoryPolicy === "single_origin" && entityHistoryCount > 0) continue;
        const signature = eventSignature(actionDefinition, location.room, objectBindings, participants);
        if (input.excludedSignatures?.has(signature)) continue;
        const repetitionCount = input.existingSignatureCounts.get(signature) ?? 0;
        const affinity = actionAffinity(actionDefinition, input.basisDomainWeights, input.skillLevels ?? []);
        const currentRoomPreference = location.room.id === input.preferredRoomId ? 1.5 : 1;
        candidates.push({
          action: actionDefinition,
          location,
          objectBindings,
          participants,
          signature,
          weight: actionDefinition.baseWeight
            * currentRoomPreference
            * (1 + affinity.domainAffinity * 8 + affinity.skillAffinity * 4)
            / (1 + repetitionCount * 2.5)
            / (1 + entityHistoryCount * 1.5),
        });
      }
    }
  }
  if (candidates.length === 0) throw new CharacterEventCandidateExhaustedError();
  const novelAction = (candidate: EventCandidate) => !input.usedActionRootKeys?.has(candidate.action.key);
  const novelObject = (candidate: EventCandidate) => candidate.objectBindings.length === 0
    || candidate.objectBindings.some((binding) =>
      !input.usedObjectDefinitionKeys?.has(binding.object.aggregate.definition.key));
  const diverseCandidates = [
    candidates.filter((candidate) => novelAction(candidate) && novelObject(candidate)),
    candidates.filter(novelAction),
    candidates.filter(novelObject),
    candidates,
  ].find((entries) => entries.length > 0)!;
  const selected = random.derive("candidate").weightedPick(
    diverseCandidates.map((candidate) => ({ value: candidate, weight: candidate.weight })),
  );
  const objectReferences = selected.objectBindings.map(objectReference);
  const occurredAtWorldTime = occurredAt(
    input.birthAt,
    input.worldTime,
    selected.action.minimumAgeYears,
    random.derive("time"),
  );
  const predicateSet = selectCharacterEventPredicateSet({
    random: random.derive("predicates"),
    birthAt: input.birthAt,
    occurredAt: occurredAtWorldTime,
    mannerProfiles: selected.action.mannerProfiles,
    maximumMannerCount: selected.action.maximumMannerCount,
    allowedMannerKeys: selected.action.allowedMannerKeys,
    excludedMannerKeys: selected.action.excludedMannerKeys,
    relatedSkillKeys: selected.action.relatedSkillKeys,
    skillLevels: input.skillLevels ?? [],
    objects: objectReferences,
    participants: selected.participants,
    aspectKeys: selected.action.aspectKeys,
    circumstanceKeys: selected.action.circumstanceKeys,
    motivationKeys: selected.action.motivationKeys,
  });
  const outcomeKey = random.derive("outcome").pick(selected.action.outcomeKeys);
  const snapshotHash = worldSnapshotHash(selected.location.room, selected.location.objects);
  const primaryObject = objectReferences[0] ?? null;
  const relatedObjects = objectReferences.slice(1);
  const skeleton = CharacterEventSkeletonSchema.parse({
    schemaVersion: 2,
    subjectCharacterId: input.subjectCharacterId,
    actionPackKey: selected.action.packKey,
    actionPackVersion: selected.action.packVersion,
    actionRootKey: selected.action.key,
    // 只保留未知世界包的最低可读回退；核心事件始终由动作语义目录重新投影。
    actionLexeme: {
      beforeObject: selected.action.expressions[0] ?? selected.action.key,
      afterObject: "",
      recordKind: selected.action.recordKind,
    },
    place: {
      roomId: selected.location.room.id,
      templateKey: selected.location.room.templateKey,
      templateVersion: selected.location.room.templateVersion,
      displayName: selected.location.roomDisplayName,
      semanticSignals: placeSignals(selected.location.room),
    },
    object: primaryObject,
    relatedObjects,
    participantReferences: selected.participants,
    occurredAtWorldTime,
    predicateSet,
    outcomeKey,
    truthStatus: "established_event",
    semanticSignals: mergeSignals(
      selected.action.semanticSignals,
      selected.action.domainSignals,
      ...objectReferences.map((object) => object.semanticSignals),
    ).slice(0, 48),
    characterBasis: {
      facetKeys: [...new Set(input.basisFacetKeys)].sort(),
      domainWeights: [...input.basisDomainWeights],
      skillLevels: [...(input.skillLevels ?? [])]
        .filter((skill) => skill.level > 0)
        .sort((first, second) => second.level - first.level || first.skillKey.localeCompare(second.skillKey)),
    },
    worldBasis: {
      roomId: selected.location.room.id,
      entityIds: [...new Set(selected.objectBindings.map((binding) => binding.object.aggregate.entity.id))],
      definitionKeys: [...new Set(selected.objectBindings.map((binding) => binding.object.aggregate.definition.key))],
      snapshotHash,
    },
    narrativeExpansion: {
      status: "not_requested",
      contractVersion: 1,
      lockedFactPaths: [
        "subjectCharacterId",
        "actionPackKey",
        "actionPackVersion",
        "actionRootKey",
        "place",
        "object",
        "relatedObjects",
        "participantReferences",
        "occurredAtWorldTime",
        "predicateSet",
        "outcomeKey",
        "truthStatus",
        "semanticSignals",
        "characterBasis",
        "worldBasis",
      ],
    },
  });
  return {
    id: stableUuidFromSeed(`${input.lifeId}|${input.subjectCharacterId}|${input.eventKey}`),
    eventKey: input.eventKey,
    skeleton,
    subSeed,
    signature: selected.signature,
  };
};
