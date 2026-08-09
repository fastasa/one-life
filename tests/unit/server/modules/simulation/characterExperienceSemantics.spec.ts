import { describe, expect, it } from "vitest";

import {
  CharacterEventAspectKeySchema,
  CharacterEventCircumstanceKeySchema,
  CharacterEventMotivationKeySchema,
  CharacterEventOutcomeKeySchema,
  CharacterEventRecordSchema,
} from "../../../../../shared/contracts/characterEvent";
import type { RoomInstance } from "../../../../../shared/contracts/world";
import type { WorldEntityAggregate, WorldEntityDefinition } from "../../../../../shared/contracts/worldEntity";
import { FIRST_ROOM_WORLD_ENTITY_DEFINITIONS } from "../../../../../server/modules/simulation/entities/firstRoomWorldEntities";
import {
  CORE_CHARACTER_EVENT_ACTIONS,
  resolveCharacterEventActions,
} from "../../../../../server/modules/simulation/characters/events/characterEventActionCatalog";
import {
  generateCharacterEventSkeleton,
  projectCharacterEventObjectCandidate,
} from "../../../../../server/modules/simulation/characters/events/characterEventGenerator";
import {
  CHARACTER_EVENT_MANNER_DEFINITIONS,
  CHARACTER_EVENT_MANNER_BY_KEY,
} from "../../../../../server/modules/simulation/characters/events/characterEventPredicateCatalog";
import {
  CHARACTER_EXPERIENCE_TIME_PREDICATES,
  renderCharacterExperienceContextFact,
} from "../../../../../server/modules/simulation/characters/events/characterExperienceRenderer";
import { projectCharacterRelationshipEvidence } from "../../../../../server/modules/simulation/characters/events/characterRelationshipEvidenceProjection";
import { SKILL_DEFINITIONS } from "../../../../../server/modules/simulation/characters/skillCatalog";
import { worldEntityDefinitionFitsContainerSlot } from "../../../../../server/modules/simulation/entities/containerCapacity";

const LIFE_ID = "00000000-0000-4000-8000-000000000501";
const CHARACTER_ID = "00000000-0000-4000-8000-000000000502";
const ROOM_ID = "00000000-0000-4000-8000-000000000503";
const WORLD_TIME = "2026-08-09T08:00:00.000Z";

const room: RoomInstance = {
  id: ROOM_ID,
  templateKey: "basic_room",
  templateVersion: 1,
  generatorKey: "orthogonal_composite_v1",
  generatorVersion: 1,
  parameters: { sizeLevel: 1, regularity: 100, complexity: 0, luxury: 20 },
  seed: "experience-semantics-room",
  geometry: {
    parts: [{ id: "main", xMeters: 0, yMeters: 0, widthMeters: 10, heightMeters: 10 }],
    outline: [
      { xMeters: 0, yMeters: 0 }, { xMeters: 10, yMeters: 0 },
      { xMeters: 10, yMeters: 10 }, { xMeters: 0, yMeters: 10 },
    ],
    bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
    areaSquareMeters: 100,
  },
  finishTier: "simple",
};

const physicalDefinitions = FIRST_ROOM_WORLD_ENTITY_DEFINITIONS.filter(
  (definition): definition is WorldEntityDefinition => definition.data.kind !== "character",
);

const aggregates: WorldEntityAggregate[] = physicalDefinitions.map((definition, index) => ({
  entity: {
    id: `00000000-0000-4000-8000-${String(510 + index).padStart(12, "0")}`,
    lifeId: LIFE_ID,
    definitionKey: definition.key,
    definitionVersion: definition.version,
    instanceKey: `experience_item_${index}`,
    lifecycle: "active",
    revision: 0,
    createdAt: WORLD_TIME,
    updatedAt: WORLD_TIME,
  },
  definition,
  location: {
    entityId: `00000000-0000-4000-8000-${String(510 + index).padStart(12, "0")}`,
    kind: "in_space",
    spaceId: ROOM_ID,
    parentEntityId: null,
    relation: null,
    slotKey: null,
    position: { xMeters: 1 + index, yMeters: 2 },
    elevationMeters: 0,
    rotationDegrees: 0,
    relativeTransform: null,
    locationVersion: 0,
    updatedAt: WORLD_TIME,
  },
  componentStates: [],
}));

const objectCandidates = aggregates.map(projectCharacterEventObjectCandidate).filter((value) => value !== null);

const generate = (
  seed: string,
  allowedActionRootKeys?: ReadonlySet<string>,
  objects: typeof objectCandidates = objectCandidates,
) => generateCharacterEventSkeleton({
  lifeId: LIFE_ID,
  subjectCharacterId: CHARACTER_ID,
  eventKey: "personal_history.event_01",
  characterSeed: seed,
  birthAt: "1985-04-03T08:00:00.000Z",
  worldTime: WORLD_TIME,
  locations: [{ room, roomDisplayName: "基础房间", objects }],
  preferredRoomId: ROOM_ID,
  basisFacetKeys: ["appearance.base"],
  basisDomainWeights: [
    { key: "activity.manual_labor", weight: 1 },
    { key: "activity.knowledge_work", weight: 0.75 },
    { key: "activity.precision_work", weight: 0.5 },
  ],
  skillLevels: SKILL_DEFINITIONS.map((skill, index) => ({ skillKey: skill.key, level: 4 + index % 13 })),
  existingSignatureCounts: new Map(),
  ...(allowedActionRootKeys ? { allowedActionRootKeys } : {}),
});

const recordFor = (generated: ReturnType<typeof generateCharacterEventSkeleton>) => CharacterEventRecordSchema.parse({
  id: generated.id,
  lifeId: LIFE_ID,
  subjectCharacterId: CHARACTER_ID,
  eventKey: generated.eventKey,
  skeleton: generated.skeleton,
  generatorVersion: "character-event-v4.0",
  subSeed: generated.subSeed,
  signature: generated.signature,
  startedAtWorldTime: generated.skeleton.occurredAtWorldTime,
  endedAtWorldTime: generated.skeleton.occurredAtWorldTime,
  rulesVersion: 5,
  createdAt: WORLD_TIME,
  updatedAt: WORLD_TIME,
});

describe("人物经历正式语义目录", () => {
  it("登记 106 个动作根、完整覆盖 58 项受控技能，并隔离跨人物随机捏造", () => {
    expect(resolveCharacterEventActions()).toHaveLength(106);
    expect(new Set(CORE_CHARACTER_EVENT_ACTIONS.map((action) => action.key)).size).toBe(106);
    const usedSkills = new Set(CORE_CHARACTER_EVENT_ACTIONS.flatMap((action) => action.relatedSkillKeys));
    expect(SKILL_DEFINITIONS.filter((skill) => !usedSkills.has(skill.key))).toEqual([]);
    expect(CORE_CHARACTER_EVENT_ACTIONS.filter((action) => action.objectSlots.length >= 2).length).toBeGreaterThanOrEqual(6);
    expect(CORE_CHARACTER_EVENT_ACTIONS.filter((action) =>
      action.objectSlots.some((objectSlot) => objectSlot.containsRole !== null))).toHaveLength(3);
    expect(CORE_CHARACTER_EVENT_ACTIONS.filter((action) =>
      action.objectSlots.some((objectSlot) => objectSlot.sameTypeAsRole !== null))).toHaveLength(1);
    expect(CORE_CHARACTER_EVENT_ACTIONS.filter((action) => action.participantRole !== null).every(
      (action) => action.generationMode === "authored_only",
    )).toBe(true);
    expect(CORE_CHARACTER_EVENT_ACTIONS.filter((action) => action.participantRole !== null)).toHaveLength(22);
    for (const actionKey of ["object.trade", "object.buy", "object.sell", "object.borrow", "object.lend", "object.give", "object.receive", "object.return"]) {
      const action = CORE_CHARACTER_EVENT_ACTIONS.find((entry) => entry.key === actionKey);
      expect(action).toMatchObject({ participantRole: "counterparty", generationMode: "authored_only" });
      expect(action?.expressions.every((expression) => expression.includes("{participant}"))).toBe(true);
    }
    for (const action of CORE_CHARACTER_EVENT_ACTIONS) {
      expect(action.expressions.length).toBeGreaterThan(0);
      expect(action.outcomeKeys.every((key) => (action.outcomePhrases[key]?.length ?? 0) > 0)).toBe(true);
    }
  });

  it("谓词不再是七个扁平副词，并且每个方式词都有维度与适用档案", () => {
    expect(CHARACTER_EVENT_MANNER_DEFINITIONS).toHaveLength(48);
    expect(CHARACTER_EVENT_MANNER_BY_KEY.size).toBe(48);
    expect(CharacterEventAspectKeySchema.options).toHaveLength(12);
    expect(CharacterEventCircumstanceKeySchema.options).toHaveLength(12);
    expect(CharacterEventMotivationKeySchema.options).toHaveLength(18);
    expect(CharacterEventOutcomeKeySchema.options).toHaveLength(31);
    expect(CHARACTER_EXPERIENCE_TIME_PREDICATES).toHaveLength(10);
    expect(CHARACTER_EVENT_MANNER_DEFINITIONS.every((definition) =>
      definition.phrases.length > 0 && definition.profileKeys.length > 0)).toBe(true);
  });

  it("多物件事件分别冻结内容物和容器，正文与引用不再反向猜词", () => {
    const generated = generate("force-multi-object", new Set(["object.store"]));
    expect(generated.skeleton.schemaVersion).toBe(2);
    expect(generated.skeleton.actionRootKey).toBe("object.store");
    expect(generated.skeleton.object?.eventRole).toBe("content");
    expect(["first_room.paper_note", "first_room.small_ring", "first_room.small_backpack"])
      .toContain(generated.skeleton.object?.definitionKey);
    expect(generated.skeleton.relatedObjects).toHaveLength(1);
    expect(generated.skeleton.relatedObjects?.[0]?.eventRole).toBe("container");
    expect(generated.skeleton.worldBasis.entityIds).toHaveLength(2);
    const fact = renderCharacterExperienceContextFact({
      event: recordFor(generated),
      targetName: "沈延秋",
      observedAtWorldTime: WORLD_TIME,
    });
    expect(fact.referenceKeys).toHaveLength(3);
    expect(fact.segments.filter((segment) => segment.kind === "reference")).toHaveLength(3);
    expect(fact.semanticFrame).toMatchObject({
      actionRootKey: "object.store",
      objectRoles: expect.arrayContaining([
        expect.objectContaining({ role: "content" }),
        expect.objectContaining({ role: "container" }),
      ]),
    });
    expect(fact.text).not.toMatch(/\{(?:content|container)\}|同类|做过一件/);
    const objectReferenceSegments = fact.segments.filter((segment) =>
      segment.kind === "reference" && segment.referenceKey.startsWith("object-"));
    expect(objectReferenceSegments.every((segment) => !/^(?:那|这|一)[件枚具只张个处]/.test(segment.text))).toBe(true);

    const jacket = physicalDefinitions.find((definition) => definition.key === "first_room.worn_jacket");
    const box = physicalDefinitions.find((definition) => definition.key === "first_room.movable_box");
    const note = physicalDefinitions.find((definition) => definition.key === "first_room.paper_note");
    if (!jacket || !box || !note || jacket.data.kind === "character") throw new Error("测试世界缺少容器容量样本");
    const jacketPocket = jacket.data.components.container?.slots[0];
    if (!jacketPocket) throw new Error("外套缺少口袋容量定义");
    expect(worldEntityDefinitionFitsContainerSlot(box, jacketPocket)).toBe(false);
    expect(worldEntityDefinitionFitsContainerSlot(note, jacketPocket)).toBe(true);
  });

  it("事实可以没有方式词，同类比对必须真的存在两个同型实例", () => {
    const lost = generate("force-zero-manner", new Set(["object.lose"]));
    expect(lost.skeleton.predicateSet.mannerKeys).toEqual([]);
    const lostFact = renderCharacterExperienceContextFact({
      event: recordFor(lost),
      targetName: "测试人物",
      observedAtWorldTime: WORLD_TIME,
    });
    expect(lostFact.text).not.toMatch(/有条理地|仔细地|徒手|熟练地/);

    expect(() => generate("compare-without-peer", new Set(["object.compare"]))).toThrow("没有更多互不重复的人物经历候选");
    const source = objectCandidates.find((candidate) => candidate.aggregate.definition.data.typeKey === "item.jewelry.ring");
    if (!source) throw new Error("测试世界缺少戒指候选");
    const duplicate = projectCharacterEventObjectCandidate({
      ...source.aggregate,
      entity: {
        ...source.aggregate.entity,
        id: "00000000-0000-4000-8000-000000000599",
        instanceKey: "experience_item_duplicate_ring",
      },
    });
    if (!duplicate) throw new Error("复制戒指没有形成物件候选");
    const compared = generate("compare-with-peer", new Set(["object.compare"]), [...objectCandidates, duplicate]);
    const comparedObjects = [compared.skeleton.object, ...compared.skeleton.relatedObjects].filter(
      (value): value is NonNullable<typeof value> => value !== null,
    );
    expect(comparedObjects).toHaveLength(2);
    expect(new Set(comparedObjects.map((object) => object.definitionKey))).toEqual(new Set([source.aggregate.definition.key]));
    expect(new Set(comparedObjects.map((object) => object.entityId)).size).toBe(2);
  });

  it("玩家正文最多投影一个过程修饰，常规成功结果不再复述动作", () => {
    const generated = generate("selective-player-projection", new Set(["object.repair"]));
    const event = recordFor(generated);
    const fact = renderCharacterExperienceContextFact({
      event: CharacterEventRecordSchema.parse({
        ...event,
        skeleton: {
          ...event.skeleton,
          predicateSet: {
            ...event.skeleton.predicateSet,
            aspectKey: "gradual_process",
            mannerKeys: ["careful", "steadily"],
          },
          outcomeKey: "improved",
        },
      }),
      targetName: "白景澄",
      observedAtWorldTime: WORLD_TIME,
    });
    expect(fact.text).toMatch(/(?:仔细地|小心地)/);
    expect(fact.text).not.toMatch(/一点一点地|稳稳地|保持着平稳的节奏|用起来.*顺手|修过以后/);
    expect(fact.text.split("。").filter(Boolean)).toHaveLength(1);
  });

  it("外套只进入缝补语义，缺少具体对方时不能随机生成借用经历", () => {
    const jacket = objectCandidates.find((candidate) =>
      candidate.aggregate.definition.data.typeKey === "clothing.jacket.canvas");
    if (!jacket) throw new Error("测试世界缺少旧帆布外套候选");
    expect(() => generate("jacket-cannot-be-repaired", new Set(["object.repair"]), [jacket]))
      .toThrow("没有更多互不重复的人物经历候选");
    expect(generate("jacket-must-be-mended", new Set(["object.mend"]), [jacket]).skeleton.actionRootKey)
      .toBe("object.mend");
    expect(() => generate("borrow-needs-counterparty", new Set(["object.borrow"])))
      .toThrow("没有更多互不重复的人物经历候选");
  });

  it("五百个稳定样本没有占位符、旧僵硬词或同维度方式冲突", () => {
    const sampledActions = new Set<string>();
    let multiObjectCount = 0;
    for (let index = 0; index < 500; index += 1) {
      const generated = generate(`semantic-sample-${index}`);
      const predicateSet = generated.skeleton.predicateSet;
      if (!predicateSet) throw new Error("v4 经历缺少分层谓词");
      sampledActions.add(generated.skeleton.actionRootKey);
      if ((generated.skeleton.relatedObjects?.length ?? 0) > 0) multiObjectCount += 1;
      const dimensions = predicateSet.mannerKeys.map((key) => CHARACTER_EVENT_MANNER_BY_KEY.get(key)?.dimension);
      expect(new Set(dimensions).size).toBe(dimensions.length);
      const fact = renderCharacterExperienceContextFact({
        event: recordFor(generated),
        targetName: "测试人物",
        observedAtWorldTime: WORLD_TIME,
      });
      expect(fact.text.length).toBeLessThanOrEqual(500);
      expect(fact.text).not.toMatch(/\{[a-z_]+\}|同类的|做过一件同类|比原先更好用|用起来.*顺手|事情办完|为了为|再，|避着旁人.*(?:当众|在人前)/);
      expect(fact.segments.filter((segment) => segment.kind === "reference" && segment.referenceKey.startsWith("object-"))
        .every((segment) => !/^(?:那|这|一)[件枚具只张个处]/.test(segment.text))).toBe(true);
      expect(new Set(fact.referenceKeys).size).toBe(fact.referenceKeys.length);
    }
    expect(sampledActions.size).toBeGreaterThanOrEqual(30);
    expect(multiObjectCount).toBeGreaterThan(0);
  });
});

describe("共享世界事件的关系证据", () => {
  const OTHER_CHARACTER_ID = "00000000-0000-4000-8000-000000000504";
  const SECOND_EVENT_ID = "00000000-0000-4000-8000-000000000505";

  const eventWith = (input: {
    id?: string;
    subjectCharacterId?: string;
    actionRootKey: string;
    outcomeKey: ReturnType<typeof CharacterEventOutcomeKeySchema.parse>;
    participantCharacterId?: string;
  }) => {
    const base = recordFor(generate(`relationship-${input.id ?? "primary"}`, new Set(["object.repair"])));
    const subjectCharacterId = input.subjectCharacterId ?? CHARACTER_ID;
    return CharacterEventRecordSchema.parse({
      ...base,
      id: input.id ?? base.id,
      subjectCharacterId,
      skeleton: {
        ...base.skeleton,
        subjectCharacterId,
        actionRootKey: input.actionRootKey,
        outcomeKey: input.outcomeKey,
        participantReferences: input.participantCharacterId ? [{
          characterId: input.participantCharacterId,
          displayName: "共同参与者",
          role: "counterparty",
        }] : [],
      },
    });
  };

  it("同一物件上时间相交的同类事件只产生可能联系", () => {
    const older = eventWith({
      id: SECOND_EVENT_ID,
      subjectCharacterId: OTHER_CHARACTER_ID,
      actionRootKey: "object.repair",
      outcomeKey: "restored",
    });
    const current = eventWith({ actionRootKey: "object.repair", outcomeKey: "improved" });
    const projected = projectCharacterRelationshipEvidence({
      event: current,
      connections: [{
        event: older,
        sharedEntityIds: [aggregates[0]!.entity.id],
        characterIds: [OTHER_CHARACTER_ID],
        temporalOverlap: true,
      }],
    });

    expect(projected).toEqual([expect.objectContaining({
      evidenceKind: "possible_shared_activity",
      certainty: "possible",
      strength: 20,
    })]);
  });

  it("作废交易不会伪造持有史，两条成立的持有记录只产生弱线索", () => {
    const older = eventWith({
      id: SECOND_EVENT_ID,
      subjectCharacterId: OTHER_CHARACTER_ID,
      actionRootKey: "object.receive",
      outcomeKey: "acquired",
    });
    const connection = {
      event: older,
      sharedEntityIds: [aggregates[0]!.entity.id],
      characterIds: [OTHER_CHARACTER_ID],
      temporalOverlap: false,
    };
    expect(projectCharacterRelationshipEvidence({
      event: eventWith({ actionRootKey: "object.buy", outcomeKey: "abandoned" }),
      connections: [connection],
    })).toEqual([]);
    expect(projectCharacterRelationshipEvidence({
      event: eventWith({ actionRootKey: "object.buy", outcomeKey: "acquired" }),
      connections: [connection],
    })).toEqual([expect.objectContaining({
      evidenceKind: "shared_possession_history",
      certainty: "possible",
    })]);
  });

  it("同一正式事件的参与者会得到已确立联系，成立的转移事件再附加所有权证据", () => {
    const projected = projectCharacterRelationshipEvidence({
      event: eventWith({
        actionRootKey: "object.give",
        outcomeKey: "delivered",
        participantCharacterId: OTHER_CHARACTER_ID,
      }),
      connections: [],
    });
    expect(projected.map((entry) => [entry.evidenceKind, entry.certainty])).toEqual([
      ["established_shared_event", "established"],
      ["ownership_transfer", "established"],
    ]);
  });
});
