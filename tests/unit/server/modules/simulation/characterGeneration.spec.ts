import { describe, expect, it } from "vitest";
import type { GenerationDomainKey } from "../../../../../shared/contracts/characterGeneration";
import type { WorldEntityAggregate } from "../../../../../shared/contracts/worldEntity";
import { CharacterEventRecordSchema } from "../../../../../shared/contracts/characterEvent";

import { renderCharacterAppearance } from "../../../../../server/modules/simulation/characters/generation/appearanceRenderer";
import { generateCharacterAppearance } from "../../../../../server/modules/simulation/characters/generation/appearanceGenerator";
import {
  CHARACTER_GENERATION_COMPONENTS,
  validateCharacterGenerationComponentCatalog,
} from "../../../../../server/modules/simulation/characters/generation/componentCatalog";
import { generateCharacterFoundation, generateCharacterSkills } from "../../../../../server/modules/simulation/characters/generation/characterFoundationGenerator";
import {
  scoreGenerationDomains,
  selectBasisDomains,
} from "../../../../../server/modules/simulation/characters/generation/domainSelection";
import { SeededRandom } from "../../../../../server/modules/simulation/characters/generation/seededRandom";
import { MARKER_ORIGIN_CAUSES } from "../../../../../server/modules/simulation/characters/generation/markerOriginCatalog";
import { currentOdorIntensity } from "../../../../../server/modules/simulation/perception/repositories/odorSourceRepository";
import { createMovementSoundEvent } from "../../../../../server/modules/simulation/perception/movementSound";
import { generateOccupationFacet, OCCUPATION_DEFINITIONS } from "../../../../../server/modules/simulation/characters/generation/occupationCatalog";
import { generateFoundationOdorSources } from "../../../../../server/modules/simulation/characters/generation/foundationOdorGenerator";
import { SKILL_DEFINITIONS } from "../../../../../server/modules/simulation/characters/skillCatalog";
import { ODOR_KEYS } from "../../../../../shared/contracts/olfaction";
import { ODOR_DESCRIPTIONS } from "../../../../../server/application/simulation/olfactionService";
import { assertObservableDescriptionProtocol } from "../../../../../server/modules/simulation/perception/observableDescription";
import {
  SpeechObservableFacetPayloadSchema,
  validateProgressiveFacetCatalog,
} from "../../../../../server/modules/simulation/characters/generation/characterFacetCatalog";
import {
  aggregateProgressiveFacetBasis,
  createProgressiveFacetBasisSource,
  generateProgressiveCharacterFacet,
  scoreProgressiveFacetComponents,
} from "../../../../../server/modules/simulation/characters/generation/progressiveFacetGeneration";
import { generateCharacterBatchDrafts } from "../../../../../server/modules/simulation/characters/generation/characterBatchGenerator";
import {
  generateCharacterEventSkeleton,
  projectCharacterEventObjectCandidate,
} from "../../../../../server/modules/simulation/characters/events/characterEventGenerator";
import { renderCharacterExperienceFact } from "../../../../../server/modules/simulation/characters/events/characterExperienceRenderer";
import { buildCharacterExperienceContext } from "../../../../../server/modules/simulation/characters/events/characterExperienceContext";

describe("角色结构化生成", () => {
  it("组件目录键唯一、有消费者且领域结构合法", () => {
    expect(validateCharacterGenerationComponentCatalog()).toBe(true);
    expect(CHARACTER_GENERATION_COMPONENTS.length).toBeGreaterThanOrEqual(60);
    expect(new Set(CHARACTER_GENERATION_COMPONENTS.map((entry) => entry.key)).size)
      .toBe(CHARACTER_GENERATION_COMPONENTS.length);
  });

  it("同种子得到相同外貌，不同种子产生不同组件或数值", () => {
    const first = generateCharacterAppearance({ seed: "stable-one", sexAtBirth: "female", ageYears: 29 });
    const replay = generateCharacterAppearance({ seed: "stable-one", sexAtBirth: "female", ageYears: 29 });
    const other = generateCharacterAppearance({ seed: "stable-two", sexAtBirth: "female", ageYears: 29 });

    expect(replay).toEqual(first);
    expect(other).not.toEqual(first);
    expect(first.componentInstances.length).toBeGreaterThanOrEqual(10);
    expect(first.measurements.heightCentimeters).toBeGreaterThan(140);
    expect(first.measurements.weightKilograms).toBeGreaterThan(35);
  });

  it("低色素关联组件同时约束肤表、毛发与虹膜，但不提交诊断", () => {
    const appearance = generateCharacterAppearance({
      seed: "target-low-pigmentation",
      sexAtBirth: "male",
      ageYears: 34,
      forcedComponentKeys: ["bundle.low_pigmentation"],
    });
    const keys = new Set(appearance.componentInstances.map((entry) => entry.componentKey));
    expect(keys.has("bundle.low_pigmentation")).toBe(true);
    expect(keys.has("skin.porcelain")).toBe(true);
    expect(keys.has("hair.white_blond")).toBe(true);
    expect(keys.has("iris.blue_grey")).toBe(true);
    const rendered = renderCharacterAppearance(appearance);
    expect(rendered.factsByTier.near.join(" ")).toContain("皮肤近乎瓷白");
    expect(rendered.factsByTier.near.join(" ")).toContain("眉睫接近白金色");
    expect(JSON.stringify(rendered)).not.toContain("白化病");
  });

  it("外貌正文按远到近组织静态特征，不把步态和临床字段写成人物长相", () => {
    for (let index = 0; index < 24; index += 1) {
      const rendered = renderCharacterAppearance(generateCharacterAppearance({
        seed: `appearance-prose-${index}`,
        sexAtBirth: index % 2 === 0 ? "female" : "male",
        ageYears: 18 + index,
      }));
      expect(rendered.factsByTier.far[0]).toMatch(/^远看，这个人/);
      expect(JSON.stringify(rendered.factsByTier)).not.toMatch(/步幅|摆臂|落脚|连续步伐|裸露部位色素很少|低色素表现/);
      expect(rendered.factsByTier.near.join(" ")).toMatch(/近看|手臂|指甲|手指|发梢|脸颊|皮肤/);
      const descriptionLines = [
        ...rendered.factsByTier.far.map((text, lineIndex) => ({ kind: lineIndex === 0 ? "presence" as const : "detail" as const, text })),
        ...rendered.factsByTier.medium.map((text) => ({ kind: "detail" as const, text })),
        ...rendered.factsByTier.near.map((text) => ({ kind: "detail" as const, text })),
        ...rendered.factsByTier.intimate.map((text) => ({ kind: "detail" as const, text })),
      ];
      expect(() => assertObservableDescriptionProtocol(descriptionLines, `appearance-prose-${index}`)).not.toThrow();
    }
  });

  it("气味正文使用明确调性和具体物质，不再返回空泛气味", () => {
    expect(ODOR_DESCRIPTIONS.natural_body).toContain("暖肤调：");
    expect(ODOR_DESCRIPTIONS.natural_body).toContain("干净棉布");
    expect(ODOR_DESCRIPTIONS.natural_body).not.toContain("皮肤与体温气味");
    for (const odorKey of ODOR_KEYS) {
      expect(ODOR_DESCRIPTIONS[odorKey]).toMatch(/调：/);
      expect(ODOR_DESCRIPTIONS[odorKey].length).toBeGreaterThan(18);
    }
  });

  it("领域累计只从允许领域选取，并在固定种子下稳定选择一到两个", () => {
    const components = CHARACTER_GENERATION_COMPONENTS.filter((entry) => [
      "trace.endurance_trained",
      "exposure.outdoor_sun",
      "marker.scar_linear_narrow",
    ].includes(entry.key));
    const allowed: ReadonlySet<GenerationDomainKey> = new Set(["activity.endurance", "environment.sun"]);
    const scores = scoreGenerationDomains(components, allowed);
    expect(scores.map((entry) => entry.key)).toEqual(["activity.endurance", "environment.sun"]);
    const selected = selectBasisDomains(components, new SeededRandom("domain-selection"), { allowedDomains: allowed });
    expect(selected.length).toBeGreaterThanOrEqual(1);
    expect(selected.length).toBeLessThanOrEqual(2);
    expect(selected.every((key) => allowed.has(key))).toBe(true);
  });

  it("逐面组件目录只保留言谈可观察资料，人物经历不再使用成句库存", () => {
    expect(validateProgressiveFacetCatalog()).toBe(true);
  });

  it("每个已定型分面先独立归一，不因组件或领域数量压倒其他面", () => {
    const appearance = createProgressiveFacetBasisSource({
      facetKey: "appearance.base",
      generatorVersion: "appearance-v-test",
      componentKeys: ["trace.formal_presentation", "trace.manual_hand_wear"],
      domainWeights: [
        { key: "social.formal_work", weight: 1 },
        { key: "activity.manual_labor", weight: 1 },
        { key: "activity.manual_labor", weight: 1 },
      ],
    });
    const experience = createProgressiveFacetBasisSource({
      facetKey: "experience.known_events",
      generatorVersion: "experience-v-test",
      componentKeys: ["event.action.place.work_shift"],
      domainWeights: [{ key: "social.service_work", weight: 1 }],
    });
    if (!appearance || !experience) throw new Error("测试分面没有生成领域信号");
    const aggregate = aggregateProgressiveFacetBasis([appearance, experience]);
    expect(aggregate.basisFacetKeys).toEqual(["appearance.base", "experience.known_events"]);
    expect(aggregate.domainWeights.find((entry) => entry.key === "social.service_work")?.weight).toBeCloseTo(0.5);
    expect(aggregate.domainWeights
      .filter((entry) => entry.key === "social.formal_work" || entry.key === "activity.manual_labor")
      .reduce((sum, entry) => sum + entry.weight, 0)).toBeCloseTo(0.5);
  });

  it("共享领域只调整候选权重，不把外观线索直接写成言谈事实", () => {
    const formalScores = scoreProgressiveFacetComponents(
      "speech.observable",
      "register",
      [{ key: "social.formal_work", weight: 1 }],
    );
    const formal = formalScores.find((entry) => entry.value.key === "speech.register.formal_precise");
    const plain = formalScores.find((entry) => entry.value.key === "speech.register.plain_direct");
    expect(formal?.affinity).toBeGreaterThan(plain?.affinity ?? 0);
    expect(formal?.weight).toBeGreaterThan(plain?.weight ?? 0);
  });

  it("言谈分面仍可零模型重放，人物经历必须转入真实世界事件生成器", () => {
    const speechFirst = generateProgressiveCharacterFacet({
      facetKey: "speech.observable",
      characterSeed: "speech-first-character",
      basisSources: [],
    });
    expect(generateProgressiveCharacterFacet({
      facetKey: "speech.observable",
      characterSeed: "speech-first-character",
      basisSources: [],
    })).toEqual(speechFirst);
    const speechFirstPayload = SpeechObservableFacetPayloadSchema.parse(speechFirst.payload);
    expect(speechFirstPayload.summaryFacts).toHaveLength(4);
    expect(() => generateProgressiveCharacterFacet({
      facetKey: "experience.known_events",
      characterSeed: "speech-first-character",
      basisSources: [],
    })).toThrow(/真实世界.*事件骨架/);
  });

  it("事件骨架只引用当前世界地点和物件，并为未来 AI 锁定事实边界", () => {
    const aggregate = {
      entity: {
        id: "00000000-0000-4000-8000-000000000211",
        lifeId: "00000000-0000-4000-8000-000000000099",
        definitionKey: "test.movable_box",
        definitionVersion: 1,
        instanceKey: "test_box",
        lifecycle: "active",
        revision: 0,
        createdAt: "2026-08-08T08:00:00.000Z",
        updatedAt: "2026-08-08T08:00:00.000Z",
      },
      definition: {
        key: "test.movable_box",
        version: 1,
        data: {
          typeKey: "furniture.box.movable",
          displayName: "测试木箱",
          kind: "furniture",
          components: {
            physical: { massKilograms: 20, movable: true, gripMode: "two_hands" },
            observable: {
              silhouette: "木箱", dominantColors: ["棕色"], tags: ["movable", "world_object"],
              commonSalience: 50, facts: [], partialFacts: [],
            },
            affordance: { actionKeys: ["move_object_to"] },
          },
        },
      },
      location: {
        entityId: "00000000-0000-4000-8000-000000000211",
        kind: "in_space",
        spaceId: "00000000-0000-4000-8000-000000000212",
        parentEntityId: null,
        relation: null,
        slotKey: null,
        position: { xMeters: 2, yMeters: 2 },
        elevationMeters: 0,
        rotationDegrees: 0,
        relativeTransform: null,
        locationVersion: 0,
        updatedAt: "2026-08-08T08:00:00.000Z",
      },
      componentStates: [],
    } satisfies WorldEntityAggregate;
    const object = projectCharacterEventObjectCandidate(aggregate);
    if (!object) throw new Error("测试物件没有投影为事件候选");
    const generated = generateCharacterEventSkeleton({
      lifeId: aggregate.entity.lifeId,
      subjectCharacterId: "00000000-0000-4000-8000-000000000213",
      eventKey: "personal_history.event_01",
      characterSeed: "world-grounded-event",
      birthAt: "1990-01-01T00:00:00.000Z",
      worldTime: "2026-08-08T08:00:00.000Z",
      locations: [{
        room: {
        id: aggregate.location.spaceId,
        templateKey: "basic_room",
        templateVersion: 1,
        generatorKey: "orthogonal_composite_v1",
        generatorVersion: 1,
        parameters: { sizeLevel: 1, regularity: 100, complexity: 0, luxury: 20 },
        seed: "room-seed",
        geometry: {
          parts: [{ id: "main", xMeters: 0, yMeters: 0, widthMeters: 8, heightMeters: 8 }],
          outline: [
            { xMeters: 0, yMeters: 0 }, { xMeters: 8, yMeters: 0 },
            { xMeters: 8, yMeters: 8 }, { xMeters: 0, yMeters: 8 },
          ],
          bounds: { minX: 0, minY: 0, maxX: 8, maxY: 8 },
          areaSquareMeters: 64,
        },
        finishTier: "simple",
        },
        roomDisplayName: "测试房间",
        objects: [object],
      }],
      basisFacetKeys: ["appearance.base"],
      basisDomainWeights: [{ key: "activity.manual_labor", weight: 1 }],
      skillLevels: [{ skillKey: "repair", level: 16 }],
      existingSignatureCounts: new Map(),
    });
    expect(generated.skeleton.place.displayName).toBe("测试房间");
    expect(generated.skeleton.worldBasis.entityIds.every((id) => id === aggregate.entity.id)).toBe(true);
    expect(generated.skeleton.narrativeExpansion).toMatchObject({ status: "not_requested", contractVersion: 1 });
    expect(generated.skeleton.characterBasis.skillLevels).toContainEqual({ skillKey: "repair", level: 16 });
    expect(generated.skeleton.narrativeExpansion.lockedFactPaths).toContain("object");
    const event = {
      id: generated.id,
      lifeId: aggregate.entity.lifeId,
      subjectCharacterId: generated.skeleton.subjectCharacterId,
      eventKey: generated.eventKey,
      skeleton: generated.skeleton,
      generatorVersion: "character-event-v2.0",
      subSeed: generated.subSeed,
      signature: generated.signature,
      startedAtWorldTime: generated.skeleton.occurredAtWorldTime,
      endedAtWorldTime: generated.skeleton.occurredAtWorldTime,
      rulesVersion: 2,
      createdAt: "2026-08-08T08:00:00.000Z",
      updatedAt: "2026-08-08T08:00:00.000Z",
    };
    const fact = renderCharacterExperienceFact({
      event, targetName: "甲", observedAtWorldTime: "2026-08-08T08:00:00.000Z",
    });
    expect(fact).toContain("测试房间");
    expect(fact).not.toMatch(/记录|听说|提起|记得|透露|不等于事实证明|只适合在已经建立/);
    const context = buildCharacterExperienceContext({
      events: [
        CharacterEventRecordSchema.parse(event),
        CharacterEventRecordSchema.parse({ ...event, id: "00000000-0000-4000-8000-000000000214", eventKey: "personal_history.event_02" }),
      ],
      targetName: "甲",
      observedAtWorldTime: "2026-08-08T08:00:00.000Z",
      rooms: [{
        id: aggregate.location.spaceId,
        templateKey: "basic_room",
        templateVersion: 1,
        generatorKey: "orthogonal_composite_v1",
        generatorVersion: 1,
        parameters: { sizeLevel: 1, regularity: 100, complexity: 0, luxury: 20 },
        seed: "room-seed",
        geometry: {
          parts: [{ id: "main", xMeters: 0, yMeters: 0, widthMeters: 8, heightMeters: 8 }],
          outline: [
            { xMeters: 0, yMeters: 0 }, { xMeters: 8, yMeters: 0 },
            { xMeters: 8, yMeters: 8 }, { xMeters: 0, yMeters: 8 },
          ],
          bounds: { minX: 0, minY: 0, maxX: 8, maxY: 8 },
          areaSquareMeters: 64,
        },
        finishTier: "simple",
      }],
      aggregates: [aggregate],
      definitions: new Map([[`${aggregate.definition.key}@${aggregate.definition.version}`, aggregate.definition]]),
    });
    expect(context.facts).toHaveLength(2);
    expect(context.references).toHaveLength(2);
    const expectedObjectReference = event.skeleton.object?.referenceMode === "entity_instance"
      ? `object-instance:${aggregate.entity.id}`
      : `object-kind:${aggregate.definition.key}@${aggregate.definition.version}`;
    expect(context.references.map((reference) => reference.referenceKey)).toEqual([
      `place:${aggregate.location.spaceId}`,
      expectedObjectReference,
    ]);
  });

  it("千人人口池草稿零模型稳定生成，并精确安插指定特殊人物", () => {
    const input = {
      lifeId: "00000000-0000-4000-8000-000000000099",
      worldTime: "2026-08-08T08:00:00.000Z",
      specification: {
        idempotencyKey: "castle-craftspeople-v1",
        batchSeed: "castle-craftspeople-seed",
        count: 1000,
        publicRoleKey: "craftsperson" as const,
        firstFacetKey: "experience.known_events" as const,
        anchorDomainKeys: [],
        ageRange: { minimumYears: 18, maximumYears: 70 },
        specialGroups: [{
          count: 1,
          covertRoleKey: "assassin" as const,
          publicRoleKey: "craftsperson" as const,
          anchorDomainKeys: ["activity.violence_exposure" as const],
        }],
      },
    };
    const first = generateCharacterBatchDrafts(input);
    const replay = generateCharacterBatchDrafts(input);
    expect(replay).toEqual(first);
    expect(first).toHaveLength(1000);
    expect(new Set(first.map((draft) => draft.id)).size).toBe(1000);
    expect(first.filter((draft) => draft.privateTags.includes("assassin"))).toHaveLength(1);
    expect(first.every((draft) => draft.publicRoleKey === "craftsperson")).toBe(true);
    expect(first.every((draft) =>
      draft.appearance === null && draft.firstFacetKey === "experience.known_events" && draft.facet === null)).toBe(true);
  });

  it("匠人相关技能按需定型时多数基础薄弱、少数熟练并保留高手", () => {
    const levels = Array.from({ length: 1000 }, (_, index) => {
      const generated = generateCharacterSkills(
        null,
        `craftsperson-skill-distribution-${index}`,
        "complete",
        ["construction", "carpentry", "metalworking", "repair", "fine_handling"],
      ).find((entry) => entry.skillKey === "construction");
      if (!generated) throw new Error("匠人技能分布没有生成建造技能");
      return generated.level;
    });
    const weak = levels.filter((level) => level <= 6).length;
    const competent = levels.filter((level) => level >= 7 && level <= 12).length;
    const expert = levels.filter((level) => level >= 13).length;
    expect(weak).toBeGreaterThan(competent);
    expect(competent).toBeGreaterThan(expert);
    expect(expert).toBeGreaterThan(50);
    expect(expert).toBeLessThan(150);
  });

  it("地图生成角色只定型第一房间必需技能，缺少记录不冒充零级", () => {
    const foundation = generateCharacterFoundation({
      creationMode: "random_generated",
      controlMode: "autonomous",
      generationSeed: "foundation-sparse-skills",
      anchorDomainKeys: ["activity.endurance"],
      forcedComponentKeys: ["trace.endurance_trained"],
    });
    const skills = new Map(foundation.skills.map((skill) => [skill.skillKey, skill]));
    expect(skills.size).toBe(6);
    expect(skills.get("running")?.level).toBeGreaterThanOrEqual(9);
    expect(skills.has("medicine")).toBe(false);
    expect(foundation.appearance.version).toBe(2);
    expect(foundation.generatorVersion).toContain("character-foundation");
  });

  it("耐力训练会约束随机体态与体重范围，不再只做软加权", () => {
    for (let index = 0; index < 80; index += 1) {
      const appearance = generateCharacterAppearance({
        seed: `endurance-constraint-${index}`,
        sexAtBirth: index % 2 === 0 ? "female" : "male",
        ageYears: 18 + (index % 55),
        forcedComponentKeys: ["trace.endurance_trained"],
      });
      const keys = new Set(appearance.componentInstances.map((entry) => entry.componentKey));
      const bmi = appearance.measurements.weightKilograms / ((appearance.measurements.heightCentimeters / 100) ** 2);
      expect(keys.has("build.soft")).toBe(false);
      expect(bmi).toBeLessThanOrEqual(25.5);
    }
  });

  it("十个固定验收种子覆盖十种职业，相关技能会生成但职业不保证高等级", () => {
    const seeds = ["001", "002", "003", "004", "006", "007", "008", "015", "027", "085"]
      .map((suffix) => `acceptance-${suffix}`);
    const occupations = new Set<string>();
    for (const seed of seeds) {
      const foundation = generateCharacterFoundation({
        creationMode: "random_generated",
        controlMode: "autonomous",
        generationSeed: seed,
        anchorDomainKeys: [],
        forcedComponentKeys: [],
      });
      if (foundation.appearance.version !== 2) throw new Error("验收角色缺少 v2 外貌");
      const occupation = generateOccupationFacet(foundation.appearance, seed, foundation.skills);
      const completeSkills = generateCharacterSkills(
        foundation.appearance,
        seed,
        "complete",
        occupation.payload.relatedSkillKeys,
      );
      occupations.add(occupation.payload.occupationKey);
      expect(completeSkills).toHaveLength(SKILL_DEFINITIONS.length);
      expect(completeSkills.filter((skill) => occupation.payload.relatedSkillKeys.includes(skill.skillKey)))
        .toHaveLength(occupation.payload.relatedSkillKeys.length);
      expect(completeSkills
        .filter((skill) => occupation.payload.relatedSkillKeys.includes(skill.skillKey))
        .every((skill) => skill.level >= 1 && skill.level <= 18)).toBe(true);
    }
    expect(occupations.size).toBe(OCCUPATION_DEFINITIONS.length);
  });

  it("基础气味以身体或穿戴物为来源，并能由水盐环境组件派生残留", () => {
    const appearance = generateCharacterAppearance({
      seed: "odor-source-chain",
      sexAtBirth: "female",
      ageYears: 31,
      forcedComponentKeys: ["trace.endurance_trained", "exposure.water_salt"],
    });
    const sources = generateFoundationOdorSources(appearance, "odor-source-chain", { hasWornItem: true });
    expect(sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceTarget: "body_surface", odorKey: "natural_body" }),
      expect.objectContaining({ sourceTarget: "worn_item", odorKey: "saltwater_residue", basisComponentKey: "exposure.water_salt" }),
      expect.objectContaining({ sourceTarget: "worn_item", odorKey: "stale_sweat", basisComponentKey: "trace.endurance_trained" }),
    ]));
  });

  it("四类疤痕均有受控原因候选，且原因目录固定为首批八项", () => {
    expect(MARKER_ORIGIN_CAUSES).toHaveLength(8);
    for (const markerType of [
      "scar_linear_narrow",
      "scar_irregular_abrasion",
      "scar_puncture_cluster",
      "scar_burn_patch",
    ]) {
      expect(MARKER_ORIGIN_CAUSES.some((cause) => cause.compatibleMarkerTypes.includes(markerType))).toBe(true);
    }
  });

  it("气味强度只由来源与世界时间派生，不需要逐分钟写库", () => {
    const source = {
      initialIntensity: 40,
      appliedAtWorldTime: "2026-08-07T00:00:00.000Z",
      decayPerWorldMinute: 0.5,
    };
    expect(currentOdorIntensity(source, "2026-08-07T00:20:00.000Z")).toBe(30);
    expect(currentOdorIntensity(source, "2026-08-07T02:00:00.000Z")).toBe(0);
  });

  it("移动声音按速度、地表和随身来源组成受控事件", () => {
    const base = {
      lifeId: "00000000-0000-4000-8000-000000000101",
      roomId: "00000000-0000-4000-8000-000000000102",
      actorId: "00000000-0000-4000-8000-000000000103",
      position: { xMeters: 2, yMeters: 3 },
      durationWorldSeconds: 5,
      carriedObjectKeys: ["worn_jacket", "small_ring"],
      worldTime: "2026-08-07T00:00:00.000Z",
      realTime: "2026-08-07T00:00:00.000Z",
    } as const;
    const walkOnRug = createMovementSoundEvent({
      ...base,
      mode: "walk",
      speedMetersPerSecond: 1.2,
      dominantSurfaceKey: "indoor.thick_rug",
    });
    const runOnWood = createMovementSoundEvent({
      ...base,
      mode: "run",
      speedMetersPerSecond: 4.5,
      dominantSurfaceKey: "indoor.wood",
    });
    expect(runOnWood.strength).toBeGreaterThan(walkOnRug.strength);
    expect(runOnWood.factsByTier.medium.join(" ")).toContain("旧木地板");
    expect(runOnWood.factsByTier.medium.join(" ")).toContain("帆布");
    expect(runOnWood.factsByTier.medium.join(" ")).toContain("金属");
  });
});
