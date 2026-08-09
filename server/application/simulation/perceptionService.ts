import { createHash, randomUUID } from "node:crypto";

import {
  InspectPerceptionTargetRequestSchema,
  LookAtRequestSchema,
  LookAtResponseSchema,
  PerceptionCaptureResultSchema,
  PerceptionSnapshotSchema,
  SpeechResponseSchema,
  StartSpeechRequestSchema,
  TargetObservationSchema,
  type AudibilityEvaluation,
  type InspectPerceptionTargetRequest,
  type LookAtRequest,
  type ObservedCharacterIdentity,
  type PerceptionCaptureResult,
  type PerceptionSnapshot,
  type PerceptionTarget,
  type SoundEvent,
  type StartSpeechRequest,
  type TargetObservation,
  type VisibilityEvaluation,
} from "../../../shared/contracts/perception";
import { WorldAlertResponseSchema } from "../../../shared/contracts/interaction";
import type { DevelopmentCharacterSnapshot } from "../../../shared/contracts/character";
import type { SceneObject, SceneObjectRuntimeState } from "../../../shared/contracts/scene";
import type { AppDatabase } from "../../infrastructure/db/client";
import { OlfactionService } from "./olfactionService";
import { CharacterRepository } from "../../modules/simulation/characters/repositories/characterRepository";
import { CharacterStateRepository } from "../../modules/simulation/characters/repositories/characterStateRepository";
import { SpeechObservableFacetPayloadSchema } from "../../modules/simulation/characters/generation/characterFacetCatalog";
import { CharacterFacetMaterializer } from "../../modules/simulation/characters/generation/characterFacetMaterializer";
import {
  observableFactsThroughTier,
  observableDescriptionLinesForSceneObject,
  observableDescriptionLinesThroughTier,
  observableProfileForCharacter,
  observableProfileForSceneObject,
  observablePartialDescriptionLinesThroughTier,
} from "../../modules/simulation/perception/observableCatalog";
import {
  assertObservableDescriptionProtocol,
  composeObservationFacts,
  observationPlacementForSceneObject,
} from "../../modules/simulation/perception/observableDescription";
import { PerceptionSnapshotRepository } from "../../modules/simulation/perception/repositories/perceptionSnapshotRepository";
import { CharacterObservationMemoryRepository } from "../../modules/simulation/perception/repositories/characterObservationMemoryRepository";
import { CharacterFacetKnowledgeRepository } from "../../modules/simulation/perception/repositories/characterFacetKnowledgeRepository";
import { SoundEventRepository } from "../../modules/simulation/perception/repositories/soundEventRepository";
import {
  CHARACTER_IDENTITY_RECOGNITION_RULES_VERSION,
  recognizeCharacterIdentity,
} from "../../modules/simulation/perception/characterIdentityRecognition";
import {
  evaluateAudibility,
  evaluateVisibility,
  normalizeAngle,
  soundFactsThroughTier,
  targetSamplePoints,
} from "../../modules/simulation/perception/spatialPerception";
import { SimulationRuntimeCoordinator, SimulationRuntimeError } from "../../modules/simulation/runtime/simulationRuntimeCoordinator";
import { RoomRepository } from "../../modules/simulation/world/repositories/roomRepository";
import { RoomSceneRepository } from "../../modules/simulation/world/repositories/roomSceneRepository";
import { applyRuntimeObjectStates } from "../../modules/simulation/world/runtimeScene";
import { loadCharacterExperienceContext } from "../../modules/simulation/characters/events/characterExperienceContext";

const VOLUME_STRENGTH = { quiet: 35, normal: 60, loud: 85 } as const;
const PERCEPTION_RULES_VERSION = 2;
const DEDUPLICATION_COOLDOWN_WORLD_SECONDS = 5;
const CHARACTER_IDENTITY_RECOGNITION_TIERS = new Set(["medium", "near", "intimate"]);

type CaptureContext = {
  lifeId: string;
  actorId: string;
  trigger: PerceptionSnapshot["trigger"];
  targetSourceId?: string;
  triggerSoundId?: string;
  requireTriggerPerceived?: boolean;
  permittedIntentKeys?: string[];
};

const dynamicObjectDescriptionLines = (object: SceneObject) => {
  if (object.supportedActionKeys.includes("open_entity")) return [];
  const lines = [];
  if (object.key === "mechanism" && object.state.activated === true) {
    lines.push({ kind: "detail" as const, text: "装置顶部的短杆正在前后往复摆动" });
  }
  if (object.key === "alarm_source" && object.state.active === true) {
    lines.push({ kind: "detail" as const, text: "警报器右上角的乳白色状态灯正在闪烁" });
  }
  assertObservableDescriptionProtocol(lines, `scene_object:${object.key}:dynamic`, { requirePresence: false });
  return lines;
};

const capabilityFactor = (character: DevelopmentCharacterSnapshot, key: "vision" | "hearing" | "speech" | "consciousness") =>
  character.bodyCapabilities.find((capability) => capability.key === key)?.factor ?? 0;

const characterSamples = (character: DevelopmentCharacterSnapshot) => {
  const { xMeters, yMeters, occupancyRadiusMeters } = character.spatial;
  return [
    { xMeters, yMeters },
    { xMeters: xMeters + occupancyRadiusMeters, yMeters },
    { xMeters: xMeters - occupancyRadiusMeters, yMeters },
    { xMeters, yMeters: yMeters + occupancyRadiusMeters },
    { xMeters, yMeters: yMeters - occupancyRadiusMeters },
  ];
};

const exposureForRuntimeObject = (
  runtimeState: SceneObjectRuntimeState | null,
) => runtimeState?.projectionVisibility === "hidden"
  ? "concealed" as const
  : runtimeState?.observationExposure ?? "exposed";

export class PerceptionService {
  public constructor(
    private readonly database: AppDatabase,
    private readonly runtime: SimulationRuntimeCoordinator,
  ) {}

  private async loadCharacters(lifeId: string): Promise<DevelopmentCharacterSnapshot[]> {
    const identities = await new CharacterRepository(this.database).findAllInLife(lifeId);
    const states = await new CharacterStateRepository(this.database)
      .findByCharacterIds(identities.map((identity) => identity.id));
    return identities.flatMap((identity) => {
      const state = states.get(identity.id);
      return state ? [{ identity, ...state }] : [];
    });
  }

  /** 人物卡上的随身物品仍逐件走物品自身的盒子、距离层级和遮挡门槛。 */
  private carriedItemObservations(input: {
    observer: DevelopmentCharacterSnapshot;
    carrier: DevelopmentCharacterSnapshot;
    objectStates: SceneObjectRuntimeState[];
    sceneObjects: SceneObject[];
    characters: DevelopmentCharacterSnapshot[];
    worldTime: string;
  }): TargetObservation["relatedObservations"] {
    const carrierPosition = {
      xMeters: input.carrier.spatial.xMeters,
      yMeters: input.carrier.spatial.yMeters,
    };
    const aimedObserver = {
      ...input.observer.spatial,
      facingDegrees: normalizeAngle(Math.atan2(
        carrierPosition.yMeters - input.observer.spatial.yMeters,
        carrierPosition.xMeters - input.observer.spatial.xMeters,
      ) * 180 / Math.PI),
    };
    const literacyLevel = input.observer.skills.find((skill) => skill.skillKey === "literacy")?.level ?? 0;
    const names = new Map(input.characters.map((character) => [character.identity.id, character.identity.name]));
    const results: TargetObservation["relatedObservations"] = [];
    for (const runtimeState of input.objectStates.filter((state) => state.carrierCharacterId === input.carrier.identity.id)) {
      const exposure = exposureForRuntimeObject(runtimeState);
      if (exposure === "concealed") continue;
      const object = input.sceneObjects.find((candidate) => candidate.key === runtimeState.objectKey);
      if (!object) continue;
      const profile = observableProfileForSceneObject(object);
      if (!profile) continue;
      const isSelf = input.observer.identity.id === input.carrier.identity.id;
      const evaluation = isSelf ? null : evaluateVisibility({
        observer: aimedObserver,
        senses: input.observer.senses,
        visionCapabilityFactor: capabilityFactor(input.observer, "vision"),
        targetId: profile.ownerId,
        targetPosition: carrierPosition,
        targetSamples: [carrierPosition],
        profile,
        sceneObjects: input.sceneObjects,
      });
      const tier = isSelf ? "intimate" as const : evaluation?.tier ?? null;
      if (!tier || (!isSelf && !evaluation?.visible)) continue;
      const lines = exposure === "partially_exposed"
        ? observablePartialDescriptionLinesThroughTier(profile, tier)
        : [
            ...observableDescriptionLinesForSceneObject(object, tier, { manualAttention: false, literacyLevel }),
            ...dynamicObjectDescriptionLines(object),
          ];
      // 部分露出却没有专门事实时不泄漏对象存在和名称。
      if (lines.length === 0) continue;
      const placement = observationPlacementForSceneObject({
        object,
        sceneObjects: input.sceneObjects,
        runtimeState,
        observerId: input.observer.identity.id,
        characterNamesById: names,
      });
      results.push({
        target: { kind: "scene_object", key: object.key },
        sourceId: profile.ownerId,
        displayName: exposure === "exposed" ? object.displayName : "部分露出的物体",
        visible: true,
        exposure,
        tier,
        distanceMeters: isSelf ? 0 : evaluation!.distanceMeters,
        description: { placement, lines },
        facts: composeObservationFacts(lines, placement),
        reasonCodes: [
          ...(isSelf ? ["carried_by_observer"] : evaluation!.reasonCodes),
          "observed_as_separate_carried_item",
        ],
        worldTime: input.worldTime,
      });
    }
    return results.sort((first, second) => first.sourceId.localeCompare(second.sourceId));
  }

  private async resolveTarget(
    lifeId: string,
    target: PerceptionTarget,
  ): Promise<{ sourceId: string; position: { xMeters: number; yMeters: number }; ref: Record<string, unknown> }> {
    if (target.kind === "character") {
      const character = (await this.loadCharacters(lifeId)).find((item) => item.identity.id === target.characterId);
      if (!character) throw new SimulationRuntimeError("not_found", "没有找到观察目标人物");
      const runtimeSpatial = (await this.runtime.getActiveSnapshot(lifeId)).spatialStates
        .find((item) => item.characterId === character.identity.id);
      if (runtimeSpatial) character.spatial = runtimeSpatial;
      return {
        sourceId: `character:${character.identity.id}`,
        position: { xMeters: character.spatial.xMeters, yMeters: character.spatial.yMeters },
        ref: { targetKind: "character", targetCharacterId: character.identity.id },
      };
    }
    const room = await new RoomRepository(this.database).findFirstInLife(lifeId);
    const storedScene = room ? await new RoomSceneRepository(this.database).findByRoomId(room.id) : null;
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    const scene = storedScene ? applyRuntimeObjectStates(storedScene, runtime.objectStates) : null;
    const object = scene?.objects.find((item) => item.key === target.key);
    if (!object) throw new SimulationRuntimeError("not_found", "没有找到观察目标物件");
    return {
      sourceId: `scene_object:${object.key}`,
      position: object.position,
      ref: { targetKind: "scene_object", targetObjectKey: object.key },
    };
  }

  /**
   * 玩家选中即观察：把注意方向临时对准目标，沿用正式距离、视觉能力、遮挡与
   * 四层资料规则，不创建行动或改写世界朝向；人物首次达到中距离时会持久化
   * 性别与外观年龄范围这两项观察记忆。
   */
  public async inspectTarget(
    lifeId: string,
    request: InspectPerceptionTargetRequest,
  ): Promise<TargetObservation> {
    const input = InspectPerceptionTargetRequestSchema.parse(request);
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    const characters = await this.loadCharacters(lifeId);
    const observer = characters.find((item) => item.identity.id === input.actorId);
    if (!observer) throw new SimulationRuntimeError("not_found", "观察者不属于这个人生");
    const runtimeSpatial = runtime.spatialStates.find((item) => item.characterId === input.actorId);
    if (runtimeSpatial) observer.spatial = runtimeSpatial;
    const room = await new RoomRepository(this.database).findFirstInLife(lifeId);
    const storedScene = room ? await new RoomSceneRepository(this.database).findByRoomId(room.id) : null;
    const scene = storedScene
      ? applyRuntimeObjectStates(storedScene, runtime.objectStates, { includeProjectionHidden: true })
      : null;
    if (!room || !scene || observer.spatial.roomId !== room.id) {
      throw new SimulationRuntimeError("not_found", "观察者当前房间不存在");
    }

    let sourceId: string;
    let displayName: string;
    let targetPosition: { xMeters: number; yMeters: number };
    let targetSamples: Array<{ xMeters: number; yMeters: number }>;
    let profile: ReturnType<typeof observableProfileForSceneObject>;
    let descriptionForTier: (tier: "far" | "medium" | "near" | "intimate") => ReturnType<typeof observableDescriptionLinesThroughTier>;
    let placement: ReturnType<typeof observationPlacementForSceneObject> | null = null;
    let heldByObserver = false;
    let exposure: SceneObjectRuntimeState["observationExposure"] = "exposed";
    let targetCharacter: DevelopmentCharacterSnapshot | null = null;
    if (input.target.kind === "scene_object") {
      const targetObjectKey = input.target.key;
      const object = scene.objects.find((item) => item.key === targetObjectKey);
      if (!object) throw new SimulationRuntimeError("not_found", "没有找到观察目标物件");
      profile = observableProfileForSceneObject(object);
      if (!profile) throw new SimulationRuntimeError("conflict", "这个目标没有可观察资料");
      sourceId = profile.ownerId;
      displayName = object.displayName;
      targetPosition = object.position;
      targetSamples = targetSamplePoints(object);
      const runtimeState = runtime.objectStates.find((state) => state.objectKey === object.key) ?? null;
      heldByObserver = runtimeState?.carrierCharacterId === input.actorId;
      exposure = exposureForRuntimeObject(runtimeState);
      placement = observationPlacementForSceneObject({
        object,
        sceneObjects: scene.objects,
        runtimeState,
        observerId: input.actorId,
        characterNamesById: new Map(characters.map((character) => [character.identity.id, character.identity.name])),
      });
      const literacyLevel = observer.skills.find((skill) => skill.skillKey === "literacy")?.level ?? 0;
      descriptionForTier = (tier) => [
        ...observableDescriptionLinesForSceneObject(object, tier, { manualAttention: true, literacyLevel }),
        ...dynamicObjectDescriptionLines(object),
      ];
    } else {
      const targetCharacterId = input.target.characterId;
      const target = characters.find((item) => item.identity.id === targetCharacterId);
      if (!target) throw new SimulationRuntimeError("not_found", "没有找到观察目标人物");
      const targetRuntimeSpatial = runtime.spatialStates.find((item) => item.characterId === target.identity.id);
      if (targetRuntimeSpatial) target.spatial = targetRuntimeSpatial;
      if (target.spatial.roomId !== room.id) throw new SimulationRuntimeError("not_found", "观察目标不在当前房间");
      targetCharacter = target;
      profile = observableProfileForCharacter(target);
      sourceId = `character:${target.identity.id}`;
      displayName = target.identity.name;
      targetPosition = { xMeters: target.spatial.xMeters, yMeters: target.spatial.yMeters };
      targetSamples = characterSamples(target);
      descriptionForTier = (tier) => profile ? observableDescriptionLinesThroughTier(profile, tier) : [];
    }

    const distanceMeters = Math.hypot(
      targetPosition.xMeters - observer.spatial.xMeters,
      targetPosition.yMeters - observer.spatial.yMeters,
    );
    const relatedObservations = targetCharacter ? this.carriedItemObservations({
      observer,
      carrier: targetCharacter,
      objectStates: runtime.objectStates,
      sceneObjects: scene.objects,
      characters,
      worldTime: runtime.clock.worldTime,
    }) : [];
    // 嗅觉与视觉分开判定：视觉受阻时仍可闻到目标身上、携带物或其附近环境的来源气味。
    const olfactory = targetCharacter && capabilityFactor(observer, "consciousness") >= 0.2
      ? await new OlfactionService(this.database).inspectCharacter({
          lifeId,
          roomId: room.id,
          observer,
          target: targetCharacter,
          worldTime: runtime.clock.worldTime,
          distanceMeters,
        })
      : null;
    const audibleFromTarget: TargetObservation["audibleFromTarget"] = [];
    if (targetCharacter && capabilityFactor(observer, "consciousness") >= 0.2) {
      const targetSounds = (await new SoundEventRepository(this.database)
        .findActiveInRoom(lifeId, room.id, runtime.clock.worldTime))
        .filter((sound) => sound.sourceCharacterId === targetCharacter!.identity.id);
      for (const sound of targetSounds) {
        const evaluation = await this.evaluateSoundForActor(lifeId, observer.identity.id, sound);
        if (!evaluation.audible || !evaluation.tier) continue;
        audibleFromTarget.push({
          sourceId: sound.id,
          sourceCharacterId: sound.sourceCharacterId,
          category: sound.category,
          tier: evaluation.tier,
          distanceMeters: evaluation.distanceMeters,
          facts: soundFactsThroughTier(sound, evaluation.tier),
        });
      }
    }
    const observationMemoryRepository = new CharacterObservationMemoryRepository(this.database);
    const storedKnownCharacterFacets = targetCharacter
      ? await new CharacterFacetKnowledgeRepository(this.database).listKnownAbout(
          observer.identity.id,
          targetCharacter.identity.id,
        )
      : [];
    const knownCharacterFacets = targetCharacter
      ? await Promise.all(storedKnownCharacterFacets.map(async (knowledge) => knowledge.facetKey === "experience.known_events"
        ? {
            ...knowledge,
            experienceContext: await loadCharacterExperienceContext({
              database: this.database,
              lifeId,
              characterId: targetCharacter.identity.id,
              targetName: targetCharacter.identity.name,
              observedAtWorldTime: runtime.clock.worldTime,
            }),
          }
        : knowledge))
      : storedKnownCharacterFacets;
    let observedCharacterIdentity: ObservedCharacterIdentity | null = targetCharacter
      ? (await observationMemoryRepository.find(observer.identity.id, targetCharacter.identity.id))
        ?.observedCharacterIdentity ?? null
      : null;
    const recognizeCurrentCharacter = async (
      tier: TargetObservation["tier"],
    ): Promise<ObservedCharacterIdentity | null> => {
      if (!targetCharacter || observedCharacterIdentity || !tier || !CHARACTER_IDENTITY_RECOGNITION_TIERS.has(tier)) {
        return observedCharacterIdentity;
      }
      const memory = await observationMemoryRepository.recognize({
        observerCharacterId: observer.identity.id,
        targetCharacterId: targetCharacter.identity.id,
        observedCharacterIdentity: recognizeCharacterIdentity(targetCharacter, runtime.clock.worldTime),
        recognizedAtWorldTime: runtime.clock.worldTime,
        rulesVersion: CHARACTER_IDENTITY_RECOGNITION_RULES_VERSION,
      });
      observedCharacterIdentity = memory.observedCharacterIdentity;
      return observedCharacterIdentity;
    };
    const unavailableReason = capabilityFactor(observer, "consciousness") < 0.2
      ? "consciousness_unavailable"
      : capabilityFactor(observer, "vision") < 0.1
        ? "vision_unavailable"
        : null;
    if (unavailableReason) {
      return TargetObservationSchema.parse({
        target: input.target,
        sourceId,
        displayName,
        visible: false,
        exposure,
        tier: null,
        distanceMeters,
        description: { placement: null, lines: [] },
        facts: [],
        reasonCodes: [unavailableReason],
        observedCharacterIdentity,
        knownCharacterFacets,
        olfactory,
        audibleFromTarget,
        worldTime: runtime.clock.worldTime,
      });
    }

    if (exposure === "concealed") {
      return TargetObservationSchema.parse({
        target: input.target,
        sourceId,
        displayName: "不可见目标",
        visible: false,
        exposure,
        tier: null,
        distanceMeters,
        description: { placement: null, lines: [] },
        facts: [],
        reasonCodes: ["concealed_by_world_relation"],
        observedCharacterIdentity,
        knownCharacterFacets,
        olfactory,
        audibleFromTarget,
        worldTime: runtime.clock.worldTime,
      });
    }

    if (targetCharacter && !profile) {
      return TargetObservationSchema.parse({
        target: input.target,
        sourceId,
        displayName,
        visible: false,
        exposure,
        tier: null,
        distanceMeters,
        description: { placement: null, lines: [] },
        facts: [],
        reasonCodes: ["appearance_unregistered"],
        observedCharacterIdentity,
        knownCharacterFacets,
        relatedObservations,
        olfactory,
        audibleFromTarget,
        worldTime: runtime.clock.worldTime,
      });
    }

    if (targetCharacter?.identity.id === observer.identity.id) {
      const lines = descriptionForTier("intimate");
      await recognizeCurrentCharacter("intimate");
      return TargetObservationSchema.parse({
        target: input.target,
        sourceId,
        displayName,
        visible: true,
        exposure,
        tier: "intimate",
        distanceMeters: 0,
        description: { placement: null, lines },
        facts: composeObservationFacts(lines, null),
        reasonCodes: ["self_at_intimate_distance"],
        observedCharacterIdentity,
        knownCharacterFacets,
        relatedObservations,
        olfactory,
        audibleFromTarget,
        worldTime: runtime.clock.worldTime,
      });
    }

    if (heldByObserver) {
      const lines = exposure === "partially_exposed"
        ? observablePartialDescriptionLinesThroughTier(profile!, "intimate")
        : descriptionForTier("intimate");
      if (lines.length === 0) {
        return TargetObservationSchema.parse({
          target: input.target,
          sourceId,
          displayName: "不可见目标",
          visible: false,
          exposure,
          tier: null,
          distanceMeters: 0,
          description: { placement: null, lines: [] },
          facts: [],
          reasonCodes: ["partial_exposure_has_no_registered_facts"],
          olfactory,
          audibleFromTarget,
          worldTime: runtime.clock.worldTime,
        });
      }
      return TargetObservationSchema.parse({
        target: input.target,
        sourceId,
        displayName,
        visible: true,
        exposure,
        tier: "intimate",
        distanceMeters: 0,
        description: { placement, lines },
        facts: composeObservationFacts(lines, placement),
        reasonCodes: ["held_by_observer"],
        olfactory,
        audibleFromTarget,
        worldTime: runtime.clock.worldTime,
      });
    }

    const aimedObserver = {
      ...observer.spatial,
      facingDegrees: normalizeAngle(Math.atan2(
        targetPosition.yMeters - observer.spatial.yMeters,
        targetPosition.xMeters - observer.spatial.xMeters,
      ) * 180 / Math.PI),
    };
    if (!profile) throw new SimulationRuntimeError("conflict", "目标缺少正式可观察资料");
    const evaluation = evaluateVisibility({
      observer: aimedObserver,
      senses: observer.senses,
      visionCapabilityFactor: capabilityFactor(observer, "vision"),
      targetId: sourceId,
      targetPosition,
      targetSamples,
      profile,
      sceneObjects: scene.objects,
    });
    const lines = evaluation.visible && evaluation.tier ? descriptionForTier(evaluation.tier) : [];
    const exposedLines = exposure === "partially_exposed" && evaluation.visible && evaluation.tier
      ? observablePartialDescriptionLinesThroughTier(profile!, evaluation.tier)
      : lines;
    const visiblePlacement = evaluation.visible ? placement : null;
    if (evaluation.visible) await recognizeCurrentCharacter(evaluation.tier);
    return TargetObservationSchema.parse({
      target: input.target,
      sourceId,
      displayName,
      visible: evaluation.visible,
      exposure,
      tier: evaluation.tier,
      distanceMeters: evaluation.distanceMeters,
      description: { placement: visiblePlacement, lines: exposedLines },
      facts: composeObservationFacts(exposedLines, visiblePlacement),
      reasonCodes: evaluation.reasonCodes,
      observedCharacterIdentity,
      knownCharacterFacets,
      relatedObservations,
      olfactory,
      audibleFromTarget,
      worldTime: runtime.clock.worldTime,
    });
  }

  public async lookAt(lifeId: string, request: LookAtRequest) {
    const input = LookAtRequestSchema.parse(request);
    const characters = await this.loadCharacters(lifeId);
    const observer = characters.find((item) => item.identity.id === input.actorId);
    if (!observer) throw new SimulationRuntimeError("not_found", "观察者不属于这个人生");
    if (input.target.kind === "character" && input.target.characterId === input.actorId) {
      throw new SimulationRuntimeError("conflict", "第一房间不能把自己作为视线目标");
    }
    if (capabilityFactor(observer, "consciousness") < 0.2) {
      throw new SimulationRuntimeError("conflict", "角色当前没有足够意识进行主动观察");
    }
    if (capabilityFactor(observer, "vision") < 0.1) {
      throw new SimulationRuntimeError("conflict", "角色当前视觉功能不足，不能进行主动视觉观察");
    }
    const target = await this.resolveTarget(lifeId, input.target);
    const action = await this.runtime.startLookAt({
      lifeId,
      actorId: input.actorId,
      idempotencyKey: input.idempotencyKey,
      targetPosition: target.position,
      targetRef: target.ref,
    });
    const perception = await this.capture({
      lifeId,
      actorId: input.actorId,
      targetSourceId: target.sourceId,
      trigger: { kind: "manual_look", sourceId: target.sourceId, reasonCodes: ["player_requested_observation"] },
    });
    if (!perception) throw new SimulationRuntimeError("conflict", "主动观察没有生成感知快照");
    return LookAtResponseSchema.parse({ action, perception });
  }

  public async speak(lifeId: string, request: StartSpeechRequest) {
    const input = StartSpeechRequestSchema.parse(request);
    const characters = await this.loadCharacters(lifeId);
    const speaker = characters.find((item) => item.identity.id === input.actorId);
    if (!speaker) throw new SimulationRuntimeError("not_found", "说话者不属于这个人生");
    if (capabilityFactor(speaker, "consciousness") < 0.2 || capabilityFactor(speaker, "speech") < 0.2) {
      throw new SimulationRuntimeError("conflict", "角色当前无法清楚发声");
    }
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    const speechFacetResult = speaker.identity.creationMode === "random_generated"
      ? await new CharacterFacetMaterializer(this.database).materializeProgressiveFacet({
          lifeId,
          characterId: speaker.identity.id,
          facetKey: "speech.observable",
          worldTime: runtime.clock.worldTime,
          materializedBy: "simulation",
        })
      : null;
    const speechFacet = speechFacetResult
      ? SpeechObservableFacetPayloadSchema.parse(speechFacetResult.record.payload)
      : null;
    const speakerRuntimeSpatial = runtime.spatialStates.find((item) => item.characterId === speaker.identity.id);
    if (speakerRuntimeSpatial) speaker.spatial = speakerRuntimeSpatial;
    const durationWorldSeconds = Math.max(0.8, [...input.content].filter((character) => !/\s/u.test(character)).length / 5);
    const now = new Date().toISOString();
    const sound: SoundEvent = {
      id: randomUUID(), lifeId, roomId: speaker.spatial.roomId,
      sourceCharacterId: speaker.identity.id,
      position: { xMeters: speaker.spatial.xMeters, yMeters: speaker.spatial.yMeters },
      strength: VOLUME_STRENGTH[input.volume], category: "speech",
      factsByTier: {
        faint: ["听见有人发出说话声"],
        medium: [
          `听见有人说：“${input.content}”`,
          ...(speechFacet ? speechFacet.summaryFacts.slice(0, 2) : []),
        ],
        strong: speechFacet
          ? speechFacet.summaryFacts.slice(2)
          : ["说话者的语气、停顿和音量都能听清"],
        intimate: ["近距离还能听见说话时细微的呼吸声"],
      },
      spokenContent: input.content,
      startedAtWorldTime: runtime.clock.worldTime,
      durationWorldSeconds,
      alertLevel: 0, rulesVersion: PERCEPTION_RULES_VERSION,
      createdAt: now, updatedAt: now,
    };
    const started = await this.runtime.startSpeech(sound, input.idempotencyKey);
    const recipients = [];
    for (const character of characters.filter((item) => item.identity.id !== speaker.identity.id)) {
      if (character.spatial.roomId !== speaker.spatial.roomId) continue;
      const evaluation = await this.evaluateSoundForActor(lifeId, character.identity.id, started.soundEvent);
      const understoodSpeech = evaluation.tier !== null && ["medium", "strong", "intimate"].includes(evaluation.tier);
      if (speechFacet && evaluation.tier && ["medium", "strong", "intimate"].includes(evaluation.tier)) {
        const complete = evaluation.tier === "strong" || evaluation.tier === "intimate";
        await new CharacterFacetKnowledgeRepository(this.database).remember({
          observerCharacterId: character.identity.id,
          targetCharacterId: speaker.identity.id,
          facetKey: "speech.observable",
          knowledgeLevel: complete ? 3 : 2,
          observedComponentKeys: complete ? speechFacet.componentKeys : speechFacet.componentKeys.slice(0, 2),
          observedFacts: complete ? speechFacet.summaryFacts : speechFacet.summaryFacts.slice(0, 2),
          sourceKinds: ["direct_speech"],
          sourceReferences: [`sound:${started.soundEvent.id}`],
          firstObservedAtWorldTime: runtime.clock.worldTime,
          lastObservedAtWorldTime: runtime.clock.worldTime,
          rulesVersion: PERCEPTION_RULES_VERSION,
        });
      }
      recipients.push({
        characterId: character.identity.id,
        heard: evaluation.audible,
        understoodSpeech,
        evaluation,
        perception: evaluation.audible
          ? await this.capture({
              lifeId,
              actorId: character.identity.id,
              trigger: { kind: "sound", sourceId: started.soundEvent.id, reasonCodes: ["new_sound_event"] },
            })
          : null,
      });
    }
    return SpeechResponseSchema.parse({ ...started, recipients });
  }

  public async triggerFirstRoomAlarm(lifeId: string, eventId: string) {
    const existing = await new SoundEventRepository(this.database).findById(eventId);
    if (existing) {
      if (existing.lifeId !== lifeId) throw new SimulationRuntimeError("conflict", "世界事件 ID 已被其他人生使用");
      return WorldAlertResponseSchema.parse({ soundEvent: existing, created: false, perceptions: [] });
    }
    const room = await new RoomRepository(this.database).findFirstInLife(lifeId);
    const storedScene = room ? await new RoomSceneRepository(this.database).findByRoomId(room.id) : null;
    const runtimeBeforeAlert = await this.runtime.getActiveSnapshot(lifeId);
    const scene = storedScene ? applyRuntimeObjectStates(storedScene, runtimeBeforeAlert.objectStates) : null;
    const alarm = scene?.objects.find((object) => object.key === "alarm_source");
    if (!room || !scene || !alarm) throw new SimulationRuntimeError("not_found", "第一房间缺少警报源");
    await this.runtime.updateObjectState({
      lifeId,
      roomId: room.id,
      objectKey: alarm.key,
      statePatch: {
        active: true,
        activeUntilWorldTime: new Date(new Date(runtimeBeforeAlert.clock.worldTime).getTime() + 8_000).toISOString(),
      },
    });
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    const now = new Date().toISOString();
    const sound: SoundEvent = {
      id: eventId, lifeId, roomId: room.id, sourceCharacterId: null,
      position: alarm.position, strength: 90, category: "room_alarm",
      factsByTier: {
        faint: ["听见持续的警报声"],
        medium: ["警报声来自房间西北侧"],
        strong: ["警报的节奏和方向都很清楚"],
        intimate: ["贴近警报器时能听见外壳的细微振动"],
      },
      spokenContent: null,
      startedAtWorldTime: runtime.clock.worldTime,
      durationWorldSeconds: 8,
      alertLevel: 2,
      rulesVersion: PERCEPTION_RULES_VERSION,
      createdAt: now,
      updatedAt: now,
    };
    const persisted = await new SoundEventRepository(this.database).create(sound);
    const characters = await this.loadCharacters(lifeId);
    const perceptions = [];
    for (const character of characters) {
      const perception = await this.capture({
        lifeId,
        actorId: character.identity.id,
        targetSourceId: `scene_object:${alarm.key}`,
        triggerSoundId: persisted.id,
        requireTriggerPerceived: true,
        permittedIntentKeys: ["seek_safety"],
        trigger: {
          kind: "world_alert",
          sourceId: persisted.id,
          reasonCodes: ["registered_room_alarm", "alert_level_2"],
        },
      });
      if (perception) perceptions.push({ actorId: character.identity.id, perception });
    }
    return WorldAlertResponseSchema.parse({ soundEvent: persisted, created: true, perceptions });
  }

  public async recentSnapshots(lifeId: string, actorId: string) {
    const actor = await new CharacterRepository(this.database).findByIdInLife(actorId, lifeId);
    if (!actor) throw new SimulationRuntimeError("not_found", "角色不属于这个人生");
    return new PerceptionSnapshotRepository(this.database).findRecentForActor(actorId);
  }

  private async evaluateSoundForActor(
    lifeId: string,
    actorId: string,
    sound: SoundEvent,
  ): Promise<AudibilityEvaluation> {
    const characters = await this.loadCharacters(lifeId);
    const listener = characters.find((item) => item.identity.id === actorId);
    if (!listener) throw new SimulationRuntimeError("not_found", "听者不属于这个人生");
    const room = await new RoomRepository(this.database).findFirstInLife(lifeId);
    const storedScene = room ? await new RoomSceneRepository(this.database).findByRoomId(room.id) : null;
    if (!room || !storedScene || listener.spatial.roomId !== sound.roomId) {
      return {
        soundEventId: sound.id, audible: false, tier: null, distanceMeters: Number.MAX_SAFE_INTEGER,
        wallCrossings: 0, score: -1000, reasonCodes: ["different_room"],
      };
    }
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    const scene = applyRuntimeObjectStates(storedScene, runtime.objectStates);
    const listenerRuntimeSpatial = runtime.spatialStates.find((item) => item.characterId === listener.identity.id);
    if (listenerRuntimeSpatial) listener.spatial = listenerRuntimeSpatial;
    const source = sound.sourceCharacterId
      ? runtime.spatialStates.find((spatial) => spatial.characterId === sound.sourceCharacterId)
        ?? characters.find((character) => character.identity.id === sound.sourceCharacterId)?.spatial
      : null;
    return evaluateAudibility({
      listener: listener.spatial,
      senses: listener.senses,
      hearingCapabilityFactor: capabilityFactor(listener, "hearing"),
      sound,
      soundPosition: source
        ? { xMeters: source.xMeters, yMeters: source.yMeters }
        : sound.position,
      sceneObjects: scene.objects,
      ambientNoise: 0,
    });
  }

  private async capture(context: CaptureContext): Promise<PerceptionCaptureResult | null> {
    const runtime = await this.runtime.getActiveSnapshot(context.lifeId);
    const characters = await this.loadCharacters(context.lifeId);
    const observer = characters.find((item) => item.identity.id === context.actorId);
    if (!observer) throw new SimulationRuntimeError("not_found", "感知角色不属于这个人生");
    const runtimeSpatial = runtime.spatialStates.find((item) => item.characterId === context.actorId);
    if (runtimeSpatial) observer.spatial = runtimeSpatial;
    const room = await new RoomRepository(this.database).findFirstInLife(context.lifeId);
    const storedScene = room ? await new RoomSceneRepository(this.database).findByRoomId(room.id) : null;
    const scene = storedScene ? applyRuntimeObjectStates(storedScene, runtime.objectStates) : null;
    if (!room || !scene || observer.spatial.roomId !== room.id) {
      throw new SimulationRuntimeError("not_found", "感知角色当前房间不存在");
    }

    const visibleFacts: PerceptionSnapshot["visibleFacts"] = [];
    const evaluations: VisibilityEvaluation[] = [];
    for (const object of scene.objects) {
      const profile = observableProfileForSceneObject(object);
      if (!profile) continue;
      const runtimeState = runtime.objectStates.find((state) => state.objectKey === object.key) ?? null;
      const exposure = exposureForRuntimeObject(runtimeState);
      if (exposure === "concealed") continue;
      const evaluation = evaluateVisibility({
        observer: observer.spatial, senses: observer.senses,
        visionCapabilityFactor: capabilityFactor(observer, "vision"),
        targetId: profile.ownerId, targetPosition: object.position,
        targetSamples: targetSamplePoints(object),
        profile, sceneObjects: scene.objects,
      });
      evaluations.push(evaluation);
      if (evaluation.visible && evaluation.tier) {
        const manualAttention = context.trigger.kind === "manual_look"
          && context.targetSourceId === profile.ownerId;
        const literacyLevel = observer.skills.find((skill) => skill.skillKey === "literacy")?.level ?? 0;
        const lines = exposure === "partially_exposed"
          ? observablePartialDescriptionLinesThroughTier(profile, evaluation.tier)
          : [
              ...observableDescriptionLinesForSceneObject(object, evaluation.tier, { manualAttention, literacyLevel }),
              ...dynamicObjectDescriptionLines(object),
            ];
        if (lines.length === 0) continue;
        const placement = observationPlacementForSceneObject({
          object,
          sceneObjects: scene.objects,
          runtimeState,
          observerId: context.actorId,
          characterNamesById: new Map(characters.map((character) => [character.identity.id, character.identity.name])),
        });
        visibleFacts.push({
          sourceId: profile.ownerId, sourceKind: "scene_object", displayName: object.displayName,
          tier: evaluation.tier, distanceMeters: evaluation.distanceMeters,
          facts: composeObservationFacts(lines, placement),
        });
      }
    }
    for (const character of characters) {
      if (character.identity.id === observer.identity.id || character.spatial.roomId !== room.id) continue;
      const runtimeTargetSpatial = runtime.spatialStates.find((item) => item.characterId === character.identity.id);
      if (runtimeTargetSpatial) character.spatial = runtimeTargetSpatial;
      const profile = observableProfileForCharacter(character);
      if (!profile) continue;
      const evaluation = evaluateVisibility({
        observer: observer.spatial, senses: observer.senses,
        visionCapabilityFactor: capabilityFactor(observer, "vision"),
        targetId: profile.ownerId,
        targetPosition: { xMeters: character.spatial.xMeters, yMeters: character.spatial.yMeters },
        targetSamples: characterSamples(character), profile, sceneObjects: scene.objects,
      });
      evaluations.push(evaluation);
      if (evaluation.visible && evaluation.tier) {
        visibleFacts.push({
          sourceId: profile.ownerId, sourceKind: "character", displayName: character.identity.name,
          tier: evaluation.tier, distanceMeters: evaluation.distanceMeters,
          facts: observableFactsThroughTier(profile, evaluation.tier),
        });
      }
    }

    const activeSounds = await new SoundEventRepository(this.database)
      .findActiveInRoom(context.lifeId, room.id, runtime.clock.worldTime);
    const audibleFacts: PerceptionSnapshot["audibleFacts"] = [];
    for (const sound of activeSounds) {
      const evaluation = await this.evaluateSoundForActor(context.lifeId, context.actorId, sound);
      if (!evaluation.audible || !evaluation.tier) continue;
      audibleFacts.push({
        sourceId: sound.id, sourceCharacterId: sound.sourceCharacterId,
        category: sound.category, tier: evaluation.tier,
        distanceMeters: evaluation.distanceMeters,
        facts: soundFactsThroughTier(sound, evaluation.tier),
      });
    }
    visibleFacts.sort((first, second) => first.sourceId.localeCompare(second.sourceId));
    audibleFacts.sort((first, second) => first.sourceId.localeCompare(second.sourceId));
    if (context.requireTriggerPerceived) {
      const sourceVisible = context.targetSourceId
        ? visibleFacts.some((fact) => fact.sourceId === context.targetSourceId)
        : false;
      const sourceAudible = context.triggerSoundId
        ? audibleFacts.some((fact) => fact.sourceId === context.triggerSoundId)
        : false;
      if (!sourceVisible && !sourceAudible) return null;
    }
    const permittedIntentKeys = context.permittedIntentKeys ?? [];
    const stableContent = {
      actorId: context.actorId,
      trigger: context.trigger,
      visibleFacts,
      audibleFacts,
      permittedIntentKeys,
      rulesVersion: PERCEPTION_RULES_VERSION,
    };
    const deduplicationHash = createHash("sha256").update(JSON.stringify(stableContent)).digest("hex");
    const repository = new PerceptionSnapshotRepository(this.database);
    const previous = await repository.findLatestMatching(context.actorId, deduplicationHash);
    if (previous && (new Date(runtime.clock.worldTime).getTime() - new Date(previous.worldTime).getTime()) / 1_000
      <= DEDUPLICATION_COOLDOWN_WORLD_SECONDS) {
      return PerceptionCaptureResultSchema.parse({
        snapshot: previous,
        created: false,
        targetEvaluation: context.targetSourceId
          ? evaluations.find((evaluation) => evaluation.sourceId === context.targetSourceId) ?? null
          : null,
      });
    }
    const snapshot = PerceptionSnapshotSchema.parse({
      id: randomUUID(), lifeId: context.lifeId, actorId: context.actorId, roomId: room.id,
      worldTime: runtime.clock.worldTime, trigger: context.trigger,
      visibleFacts, audibleFacts, permittedIntentKeys, deduplicationHash,
      rulesVersion: PERCEPTION_RULES_VERSION, createdAt: new Date().toISOString(),
    });
    const persisted = await repository.create(snapshot);
    return PerceptionCaptureResultSchema.parse({
      snapshot: persisted,
      created: true,
      targetEvaluation: context.targetSourceId
        ? evaluations.find((evaluation) => evaluation.sourceId === context.targetSourceId) ?? null
        : null,
    });
  }
}
