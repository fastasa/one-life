import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import {
  ConversationActionCandidateSchema,
  ConversationSnapshotSchema,
  SubmitConversationEntryRequestSchema,
  type ConversationActionCandidate,
  type ConversationMessage,
  type ConversationSnapshot,
  type ConversationStreamPhase,
  type ConversationTurn,
  type SubmitConversationEntryRequest,
} from "../../../shared/contracts/conversation";
import type { DevelopmentCharacterSnapshot } from "../../../shared/contracts/character";
import type { WorldAlertResponse } from "../../../shared/contracts/interaction";
import {
  SPEECH_CONTENT_MAX_LENGTH,
  type PerceptionSnapshot,
  type SpeechResponse,
  type StartSpeechRequest,
} from "../../../shared/contracts/perception";
import type { RunningAction, SimulationRuntimeSnapshot } from "../../../shared/contracts/simulation";
import { NarrativePersonalityFacetPayloadSchema } from "../../../shared/contracts/personality";
import type { AppDatabase, DatabaseSession } from "../../infrastructure/db/client";
import type { ModelCompletionRequest, ModelGateway } from "../../modules/model-runtime/contracts";
import { ModelGatewayError } from "../../modules/model-runtime/contracts";
import { buildStableModelEnvelope } from "../../modules/model-runtime/stableEnvelope";
import { CharacterRepository } from "../../modules/simulation/characters/repositories/characterRepository";
import { CharacterStateRepository } from "../../modules/simulation/characters/repositories/characterStateRepository";
import { CharacterFacetRepository } from "../../modules/simulation/characters/repositories/characterFacetRepository";
import { loadCharacterExperienceContext } from "../../modules/simulation/characters/events/characterExperienceContext";
import { renderCharacterAppearance } from "../../modules/simulation/characters/generation/appearanceRenderer";
import { PerceptionSnapshotRepository } from "../../modules/simulation/perception/repositories/perceptionSnapshotRepository";
import { decideCharacterRequest } from "../../modules/simulation/personality/decisionRules";
import { DecisionReceiptRepository } from "../../modules/simulation/personality/repositories/decisionReceiptRepository";
import { SimulationRuntimeCoordinator, SimulationRuntimeError } from "../../modules/simulation/runtime/simulationRuntimeCoordinator";
import { ConversationRepository } from "../../modules/conversation/repositories/conversationRepository";
import { ModelCallRepository } from "../../modules/conversation/repositories/modelCallRepository";
import { parseDeterministicCommand } from "../../modules/conversation/commandParser";
import { MovementService } from "../simulation/movementService";
import { ObjectInteractionService } from "../simulation/objectInteractionService";
import { PerceptionService } from "../simulation/perceptionService";

const RoleOutputSchema = z.object({
  reply: z.string().trim().min(1).max(SPEECH_CONTENT_MAX_LENGTH),
  intentKey: z.string().regex(/^[a-z][a-z0-9_]*$/).nullable().default(null),
});

const PromotingRoleOutputSchema = RoleOutputSchema.extend({
  personalityProfile: z.string().trim().min(40).max(3_000),
});

const NARRATIVE_PERSONALITY_GENERATOR_VERSION = "personality-narrative-v1.0";

const ACTION_LABELS: Record<string, string> = {
  walk_to: "移动",
  run_to: "跑步移动",
  face_to: "转向",
  look_at: "观察",
  speak: "说话",
  pick_up: "拿起物件",
  put_down: "放下物件",
  move_object_to: "拖动物件",
  carry_to: "搬运物件（旧行动）",
  open_entity: "打开物件",
  close_entity: "关闭物件",
  search_container: "搜索柜体",
  manipulate_mechanism: "操作机构",
  equip_item: "穿戴物件",
  unequip_item: "卸下物件",
  stow_item: "收纳物件",
  take_out_item: "取出物件",
  wait_for: "等待",
  stop_action: "停止行动",
};

const prefixFor = (type: ConversationMessage["type"]) => ({
  player: "[用户]",
  character: "[角色]",
  world: "[世界]",
  action: "[执行]",
})[type];

const parseJsonContent = (content: string) => {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return JSON.parse(fenced?.[1] ?? trimmed) as unknown;
};

export const extractRoleReplyPreview = (content: string) => {
  const match = /"reply"\s*:\s*"/u.exec(content);
  if (!match) return "";
  const start = match.index + match[0].length;
  let output = "";
  for (let index = start; index < content.length; index += 1) {
    const character = content[index]!;
    if (character === '"') break;
    if (character !== "\\") {
      output += character;
      continue;
    }
    const escaped = content[index + 1];
    if (escaped === undefined) break;
    index += 1;
    if (escaped === "u") {
      const code = content.slice(index + 1, index + 5);
      if (!/^[0-9a-f]{4}$/iu.test(code)) break;
      output += String.fromCharCode(Number.parseInt(code, 16));
      index += 4;
      continue;
    }
    output += ({ '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" } as Record<string, string>)[escaped] ?? escaped;
  }
  return output;
};

export type ConversationSubmitObserver = {
  onProgress?: (event: {
    phase: ConversationStreamPhase;
    turnId: string;
    characterId: string | null;
  }) => void;
  onReplyPreview?: (event: {
    turnId: string;
    characterId: string;
    content: string;
  }) => void;
};

export class ConversationService {
  private readonly conversations: ConversationRepository;
  private readonly modelCalls: ModelCallRepository;
  private readonly decisions: DecisionReceiptRepository;
  private readonly movement: MovementService;
  private readonly objects: ObjectInteractionService;
  private readonly perception: PerceptionService;
  private readonly activeModelControllers = new Map<string, AbortController>();
  private readonly activeTurnProcessors = new Set<string>();

  public constructor(
    private readonly database: AppDatabase,
    private readonly runtime: SimulationRuntimeCoordinator,
    private readonly modelGateway: ModelGateway,
  ) {
    this.conversations = new ConversationRepository(database);
    this.modelCalls = new ModelCallRepository(database);
    this.decisions = new DecisionReceiptRepository(database);
    this.movement = new MovementService(database, runtime);
    this.objects = new ObjectInteractionService(database, runtime);
    this.perception = new PerceptionService(database, runtime);
  }

  public modelRuntime() {
    return this.modelGateway.describe();
  }

  private async characters(lifeId: string): Promise<DevelopmentCharacterSnapshot[]> {
    const identities = await new CharacterRepository(this.database).findAllInLife(lifeId);
    const states = await new CharacterStateRepository(this.database)
      .findByCharacterIds(identities.map((identity) => identity.id));
    const runtime = await this.runtime.getActiveSnapshot(lifeId);
    return identities.flatMap((identity) => {
      const state = states.get(identity.id);
      if (!state) return [];
      const spatial = runtime.spatialStates.find((item) => item.characterId === identity.id);
      return [{ identity, ...state, ...(spatial ? { spatial } : {}) }];
    });
  }

  private async worldTime(lifeId: string) {
    return (await this.runtime.getActiveSnapshot(lifeId)).clock.worldTime;
  }

  private async append(input: {
    lifeId: string;
    conversationId: string;
    turnId?: string | null;
    type: ConversationMessage["type"];
    content: string;
    sourceRefId?: string | null;
    visibleToCharacterIds?: string[];
    deduplicationKey: string;
    worldTime?: string;
  }) {
    return this.conversations.appendMessage({
      conversationId: input.conversationId,
      ...(input.turnId !== undefined ? { turnId: input.turnId } : {}),
      type: input.type,
      content: input.content,
      ...(input.sourceRefId !== undefined ? { sourceRefId: input.sourceRefId } : {}),
      ...(input.visibleToCharacterIds !== undefined ? { visibleToCharacterIds: input.visibleToCharacterIds } : {}),
      deduplicationKey: input.deduplicationKey,
      worldTime: input.worldTime ?? await this.worldTime(input.lifeId),
    });
  }

  private actionStartText(action: RunningAction) {
    const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
    const label = action.actionKey === "open_entity"
      ? objectKey === "paper_note" ? "展开纸条" : objectKey === "cabinet" ? "打开柜体" : "打开物件"
      : action.actionKey === "close_entity"
        ? objectKey === "paper_note" ? "折起纸条" : objectKey === "cabinet" ? "关闭柜体" : "关闭物件"
        : ACTION_LABELS[action.actionKey] ?? action.actionKey;
    return `${label}行动已开始。`;
  }

  private shouldPublishActionLifecycle(action: RunningAction) {
    return action.input.playerFeedback !== "silent";
  }

  private actionTerminalText(action: RunningAction, runtime: SimulationRuntimeSnapshot) {
    const label = ACTION_LABELS[action.actionKey] ?? action.actionKey;
    if (action.status === "completed") {
      const actorSpatial = runtime.spatialStates.find((state) => state.characterId === action.actorId);
      if (["walk_to", "run_to", "carry_to"].includes(action.actionKey) && actorSpatial) {
        return `${label}已完成，当前位置（${actorSpatial.xMeters.toFixed(2)}，${actorSpatial.yMeters.toFixed(2)}）米。`;
      }
      if (action.actionKey === "move_object_to") {
        const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
        const objectState = objectKey ? runtime.objectStates.find((state) => state.objectKey === objectKey) : null;
        return objectState
          ? `拖动物件已完成，物件位于（${objectState.position.xMeters.toFixed(2)}，${objectState.position.yMeters.toFixed(2)}）米。`
          : "拖动物件已完成。";
      }
      if (action.actionKey === "face_to" && actorSpatial) {
        return `转向已完成，当前朝向 ${Math.round(actorSpatial.facingDegrees)}°。`;
      }
      const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
      if (action.actionKey === "search_container" && objectKey === "cabinet") {
        const note = runtime.objectStates.find((state) => state.objectKey === "paper_note");
        return note?.projectionVisibility === "visible"
          ? "搜索已完成，在柜体抽屉里发现了一张折叠纸条。"
          : "搜索柜体已完成，没有发现新的可见物件。";
      }
      if ((action.actionKey === "open_entity" || action.actionKey === "close_entity") && objectKey) {
        const opening = action.actionKey === "open_entity";
        if (objectKey === "cabinet") return `柜体抽屉已${opening ? "打开" : "关闭"}。`;
        if (objectKey === "paper_note") return `纸条已${opening ? "展开" : "折起"}。`;
        if (objectKey === "small_backpack") return `背包已${opening ? "打开" : "关闭"}。`;
      }
      if (action.actionKey === "equip_item") return "物件已穿戴。";
      if (action.actionKey === "unequip_item") return "物件已卸下并拿在手中。";
      if (action.actionKey === "stow_item") return "物件已收进容器。";
      if (action.actionKey === "take_out_item") return "物件已从容器取出。";
      if (action.actionKey === "look_at") return "观察已完成，可见资料已经更新。";
      return `${label}行动已完成。`;
    }
    if (action.status === "interrupted") return `${label}行动已中断：${action.reasonCode ?? "原因未登记"}。`;
    return `${label}行动失败：${action.reasonCode ?? "原因未登记"}。`;
  }

  private async synchronizeActionMessages(lifeId: string, conversationId: string) {
    const runtime = await this.runtime.getSnapshot(lifeId);
    const events = runtime.actions.filter((action) => this.shouldPublishActionLifecycle(action)).flatMap((action) => [
      {
        action,
        kind: "started" as const,
        worldTime: action.startedAtWorldTime,
      },
      ...(["completed", "failed", "interrupted"].includes(action.status)
        ? [{
            action,
            kind: "terminal" as const,
            worldTime: action.endedAtWorldTime ?? action.lastAdvancedAtWorldTime,
          }]
        : []),
    ]).sort((left, right) =>
      left.worldTime.localeCompare(right.worldTime)
      || (left.kind === right.kind ? 0 : left.kind === "started" ? -1 : 1)
      || left.action.id.localeCompare(right.action.id));
    for (const event of events) {
      const { action } = event;
      await this.append({
        lifeId,
        conversationId,
        type: "action",
        content: event.kind === "started" ? this.actionStartText(action) : this.actionTerminalText(action, runtime),
        sourceRefId: action.id,
        visibleToCharacterIds: [action.actorId],
        deduplicationKey: event.kind === "started"
          ? `action:${action.id}:started`
          : `action:${action.id}:terminal:${action.status}`,
        worldTime: event.worldTime,
      });
    }
  }

  public async snapshot(lifeId: string): Promise<ConversationSnapshot> {
    const thread = await this.conversations.ensureThread(lifeId);
    await this.synchronizeActionMessages(lifeId, thread.id);
    return ConversationSnapshotSchema.parse({
      conversation: await this.conversations.ensureThread(lifeId),
      messages: await this.conversations.listMessages(thread.id),
      turns: await this.conversations.listTurns(thread.id),
      modelCalls: await this.modelCalls.listForConversation(thread.id),
      decisions: await this.decisions.listForConversation(thread.id),
      modelRuntime: this.modelGateway.describe(),
    });
  }

  private async createTurn(lifeId: string, input: SubmitConversationEntryRequest) {
    const thread = await this.conversations.ensureThread(lifeId);
    // 新输入前先提交已经发生的生命周期，保证追加序列不把旧世界事件放到新台词之后。
    await this.synchronizeActionMessages(lifeId, thread.id);
    const requestContent = "content" in input ? input.content : "";
    const requestedTurnId = randomUUID();
    const turn = await this.conversations.createTurn({
      id: requestedTurnId,
      conversationId: thread.id,
      lifeId,
      idempotencyKey: input.idempotencyKey,
      entryType: input.entryType,
      actorId: input.actorId,
      targetCharacterId: "targetCharacterId" in input ? input.targetCharacterId : null,
      requestContent,
      requestPayload: input as unknown as Record<string, unknown>,
    });
    const duplicate = turn.id !== requestedTurnId;
    if (duplicate && !isDeepStrictEqual(turn.requestPayload, input)) {
      throw new SimulationRuntimeError("conflict", "同一个幂等键不能提交不同的会话内容");
    }
    return { thread, turn, duplicate };
  }

  private async executeCandidate(input: {
    lifeId: string;
    turn: ConversationTurn;
    actorId: string;
    candidate: ConversationActionCandidate;
    effort: "minimal" | "normal" | "focused" | "maximum";
  }): Promise<RunningAction> {
    const idempotencyKey = `conversation:${input.turn.id}:${input.candidate.actionKey}`;
    const { actionKey } = input.candidate;
    if (actionKey === "walk_to" || actionKey === "run_to") {
      const args = input.candidate.arguments as { xMeters: number; yMeters: number };
      return this.movement.start(input.lifeId, {
        actorId: input.actorId,
        idempotencyKey,
        mode: actionKey === "run_to" ? "run" : "walk",
        effort: input.effort,
        target: { xMeters: args.xMeters, yMeters: args.yMeters },
        waypoints: [],
      });
    }
    if (actionKey === "face_to") {
      const args = input.candidate.arguments as { objectKey: string };
      return this.objects.faceTo(input.lifeId, {
        actorId: input.actorId,
        idempotencyKey,
        target: { kind: "scene_object", key: args.objectKey },
      });
    }
    if (actionKey === "look_at") {
      const args = input.candidate.arguments as { objectKey: string };
      return (await this.perception.lookAt(input.lifeId, {
        actorId: input.actorId,
        idempotencyKey,
        target: { kind: "scene_object", key: args.objectKey },
      })).action;
    }
    if (["pick_up", "put_down", "open_entity", "close_entity", "search_container", "manipulate_mechanism"].includes(actionKey)) {
      const args = input.candidate.arguments as { objectKey: string; xMeters?: number; yMeters?: number };
      const putTarget = input.candidate.arguments as { objectKey: string; xMeters: number; yMeters: number };
      return (await this.objects.startObjectAction(input.lifeId, {
        actorId: input.actorId,
        idempotencyKey,
        actionKey: actionKey as "pick_up" | "put_down" | "open_entity" | "close_entity" | "search_container" | "manipulate_mechanism",
        objectKey: args.objectKey,
        ...(actionKey === "put_down" ? { targetPosition: { xMeters: putTarget.xMeters, yMeters: putTarget.yMeters } } : {}),
      })).action;
    }
    if (actionKey === "move_object_to") {
      const args = input.candidate.arguments as { objectKey: string; xMeters: number; yMeters: number };
      return (await this.objects.moveObjectTaskTo(input.lifeId, {
        actorId: input.actorId,
        idempotencyKey,
        objectKey: args.objectKey,
        effort: input.effort,
        target: { xMeters: args.xMeters, yMeters: args.yMeters },
        waypoints: [],
      })).action;
    }
    if (actionKey === "wait_for") {
      const args = input.candidate.arguments as { durationWorldSeconds: number };
      return this.runtime.startDevelopmentAction(input.lifeId, {
        actorId: input.actorId,
        idempotencyKey,
        actionKey: "wait_for",
        occupiedChannels: { attention: 0.1 },
        durationWorldSeconds: args.durationWorldSeconds,
        input: {},
      });
    }
    const args = input.candidate.arguments as { actionId: string };
    return this.runtime.stopAction(input.lifeId, args.actionId);
  }

  private async modelCompletion(input: {
    lifeId: string;
    conversationId: string;
    turnId: string;
    characterId?: string | null;
    request: ModelCompletionRequest;
    idempotencyKey: string;
    onTextDelta?: (delta: string, accumulated: string) => void;
  }) {
    const callId = randomUUID();
    const runtimeDescription = this.modelGateway.describe(input.request.pipeline);
    const envelope = buildStableModelEnvelope(input.request);
    const previous = await this.modelCalls.findPreviousForContinuity(input.lifeId, input.request.continuityKey, callId);
    const firstDiffSource = !previous
      ? null
      : previous.systemHash !== envelope.systemHash
        ? "system"
        : previous.messagePrefixHash !== envelope.messagePrefixHash
          ? "stable_prefix"
          : previous.requestEnvelopeHash !== envelope.requestEnvelopeHash
            ? "message_tail"
            : null;
    let call = await this.modelCalls.create({
      id: callId,
      lifeId: input.lifeId,
      conversationId: input.conversationId,
      turnId: input.turnId,
      ...(input.characterId !== undefined ? { characterId: input.characterId } : {}),
      pipeline: input.request.pipeline,
      provider: runtimeDescription.provider,
      model: runtimeDescription.model,
      idempotencyKey: input.idempotencyKey,
      continuityKey: input.request.continuityKey,
      systemHash: envelope.systemHash,
      messagePrefixHash: envelope.messagePrefixHash,
      requestEnvelopeHash: envelope.requestEnvelopeHash,
      firstDiffSource,
    });
    if (call.status === "succeeded") return { call, content: call.responseContent };
    if (call.status === "blocked" || call.status === "failed") return { call, content: null };
    if (!runtimeDescription.available) {
      call = await this.modelCalls.complete({ id: call.id, status: "blocked", errorCode: "MODEL_NOT_CONFIGURED" });
      return { call, content: null };
    }
    const controller = new AbortController();
    this.activeModelControllers.set(input.turnId, controller);
    const pauseReason = `model_generation:${call.id}`;
    await this.runtime.setAutomaticPauseReason(input.lifeId, pauseReason, true);
    try {
      const result = await this.modelGateway.complete(input.request, {
        signal: controller.signal,
        ...(input.onTextDelta ? { onTextDelta: input.onTextDelta } : {}),
      });
      call = await this.modelCalls.complete({
        id: call.id,
        status: "succeeded",
        responseContent: result.content,
        usage: result.usage,
      });
      return { call, content: result.content };
    } catch (error) {
      const code = error instanceof ModelGatewayError ? error.code : "MODEL_REQUEST_FAILED";
      call = await this.modelCalls.complete({ id: call.id, status: "failed", errorCode: code });
      return { call, content: null };
    } finally {
      if (this.activeModelControllers.get(input.turnId) === controller) {
        this.activeModelControllers.delete(input.turnId);
      }
      await this.runtime.setAutomaticPauseReason(input.lifeId, pauseReason, false);
    }
  }

  private async promptHistory(conversationId: string, characterId: string, currentTurnId: string) {
    const messages = await this.conversations.listMessages(conversationId);
    return messages
      .filter((message) => message.turnId !== currentTurnId && message.visibleToCharacterIds.includes(characterId))
      .map((message) => ({
        role: message.type === "character" ? "assistant" as const : "user" as const,
        content: `${prefixFor(message.type)} ${message.content}`,
      }));
  }

  private async commitRoleOutput(input: {
    lifeId: string;
    conversationId: string;
    turn: ConversationTurn;
    character: DevelopmentCharacterSnapshot;
    perception: PerceptionSnapshot | null;
    modelCallId: string;
    parsed: z.infer<typeof RoleOutputSchema>;
  }) {
    let spoken: SpeechResponse;
    try {
      spoken = await this.perception.speak(input.lifeId, {
        actorId: input.character.identity.id,
        idempotencyKey: `model-speech:${input.modelCallId}`,
        content: input.parsed.reply,
        volume: "normal",
      });
    } catch (error) {
      await this.append({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turnId: input.turn.id,
        type: "action",
        content: `角色回复已经生成，但当前无法发声：${error instanceof Error ? error.message : "行动通道不可用"}`,
        sourceRefId: input.modelCallId,
        visibleToCharacterIds: [input.character.identity.id],
        deduplicationKey: `model-call:${input.modelCallId}:speech-blocked`,
      });
      await this.conversations.updateTurn(input.turn.id, {
        status: "model_failed",
        errorCode: "CHARACTER_SPEECH_BLOCKED",
        modelCallId: input.modelCallId,
      });
      return null;
    }
    const visibleTo = [
      input.character.identity.id,
      ...spoken.recipients.filter((recipient) => recipient.understoodSpeech).map((recipient) => recipient.characterId),
    ];
    await this.append({
      lifeId: input.lifeId,
      conversationId: input.conversationId,
      turnId: input.turn.id,
      type: "character",
      content: input.parsed.reply,
      sourceRefId: input.modelCallId,
      visibleToCharacterIds: visibleTo,
      deduplicationKey: `model-call:${input.modelCallId}:spoken-reply`,
    });
    if (input.parsed.intentKey) {
      await this.executeIntent({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turn: input.turn,
        character: input.character,
        perception: input.perception,
        intentKey: input.parsed.intentKey,
        modelCallId: input.modelCallId,
      });
    }
    await this.conversations.updateTurn(input.turn.id, {
      status: "completed",
      errorCode: null,
      completedAt: new Date().toISOString(),
      modelCallId: input.modelCallId,
    });
    return input.parsed;
  }

  private async roleReply(input: {
    lifeId: string;
    conversationId: string;
    turn: ConversationTurn;
    character: DevelopmentCharacterSnapshot;
    perception?: PerceptionSnapshot | null;
    formalResult: Record<string, unknown>;
    retryKey?: string;
    observer?: ConversationSubmitObserver;
  }) {
    input.observer?.onProgress?.({
      phase: "generating",
      turnId: input.turn.id,
      characterId: input.character.identity.id,
    });
    const facetRepository = new CharacterFacetRepository(this.database);
    const storedPersonalityFacet = await facetRepository.find(input.character.identity.id, "personality.narrative");
    const storedPersonality = NarrativePersonalityFacetPayloadSchema.safeParse(storedPersonalityFacet?.payload);
    const effectivePersonality = storedPersonality.success
      ? storedPersonality.data.description
      : input.character.profile.expressionNotes;
    const shouldPromotePersonality = input.character.identity.creationMode === "random_generated"
      && !storedPersonality.success
      && effectivePersonality.trim().length === 0;
    const appearanceFacts = input.character.profile.appearance?.version === 2
      ? renderCharacterAppearance(input.character.profile.appearance).factsByTier
      : input.character.profile.appearance?.factsByTier ?? null;
    const experienceContext = await loadCharacterExperienceContext({
      database: this.database,
      lifeId: input.lifeId,
      characterId: input.character.identity.id,
      targetName: input.character.identity.name,
      observedAtWorldTime: await this.worldTime(input.lifeId),
    });
    const personalityBasis = shouldPromotePersonality ? {
      appearanceFacts: appearanceFacts
        ? [
            ...appearanceFacts.far,
            ...appearanceFacts.medium,
            ...appearanceFacts.near,
          ].slice(0, 8)
        : [],
      facets: input.character.facets.map((facet) => ({
        facetKey: facet.facetKey,
        summaryFacts: Array.isArray((facet.payload as { summaryFacts?: unknown }).summaryFacts)
          ? (facet.payload as { summaryFacts: unknown[] }).summaryFacts.filter((fact): fact is string => typeof fact === "string")
          : [],
      })).filter((facet) => facet.facetKey !== "personality.narrative" && facet.facetKey !== "experience.known_events"),
    } : null;
    const request: ModelCompletionRequest = {
      pipeline: "character_reply",
      continuityKey: `character:${input.character.identity.id}:reply:v4`,
      system: [
        "你负责扮演一个角色，只表达已确定的感受、态度和语言。",
        "不得宣告未由程序完成的移动、物件变化、看见或听见。",
        "人物经历上下文只用于保持已确定事实：semanticFrame 是动作、时间、方式、情境、动机、结果和引用角色的权威语义，text 只是玩家可读投影；references 已按稳定键去重，不得重复补写或另造地点、物件和参与者。referenceKey、objectKey、内部键和资料分类不得出现在角色台词中。",
        shouldPromotePersonality
          ? "这是该普通人物第一次成为需要模型持续扮演的重要人物。请在同一次回复中写出一段连贯的自然语言人格资料：包含稳定气质、待人方式、内在矛盾和表达习惯；不要写数值轴、诊断、固定经历或未给出的事实。"
          : "沿用已经保存的自然语言人格资料，不要重新生成或改写人格。",
        shouldPromotePersonality
          ? "只能输出 JSON：{\"reply\":\"角色实际说出口的话\",\"intentKey\":null或本轮允许键,\"personalityProfile\":\"自然语言人格资料\"}。"
          : "只能输出 JSON：{\"reply\":\"角色实际说出口的话\",\"intentKey\":null或本轮允许键}。",
        "普通台词不能修改世界；意图也只是候选，最终由程序校验。",
      ].join("\n"),
      stableCharacterContext: {
        characterId: input.character.identity.id,
        name: input.character.identity.name,
        expressionNotes: effectivePersonality,
        ...(experienceContext ? { experienceContext } : {}),
        ...(personalityBasis ? { personalityBasis } : {}),
        contractVersion: 4,
      },
      history: await this.promptHistory(input.conversationId, input.character.identity.id, input.turn.id),
      tailContext: {
        currentSpeech: input.turn.requestContent || null,
        perception: input.perception ? {
          snapshotId: input.perception.id,
          visibleFacts: input.perception.visibleFacts,
          audibleFacts: input.perception.audibleFacts,
          permittedIntentKeys: input.perception.permittedIntentKeys,
        } : null,
        formalResult: input.formalResult,
      },
      outputContract: {
        type: "object",
        required: shouldPromotePersonality
          ? ["reply", "intentKey", "personalityProfile"]
          : ["reply", "intentKey"],
        intentKeys: input.perception?.permittedIntentKeys ?? [],
      },
      temperature: 0.8,
      maxTokens: shouldPromotePersonality ? 900 : 500,
    };
    let streamedPreview = "";
    const completion = await this.modelCompletion({
      lifeId: input.lifeId,
      conversationId: input.conversationId,
      turnId: input.turn.id,
      characterId: input.character.identity.id,
      request,
      idempotencyKey: input.retryKey
        ? `role:${input.turn.id}:retry:${input.retryKey}`
        : `role:${input.turn.id}:${input.character.identity.id}`,
      ...(input.observer ? { onTextDelta: (_delta: string, accumulated: string) => {
        const preview = extractRoleReplyPreview(accumulated);
        if (preview === streamedPreview) return;
        streamedPreview = preview;
        input.observer!.onReplyPreview?.({
          turnId: input.turn.id,
          characterId: input.character.identity.id,
          content: preview,
        });
      } } : {}),
    });
    await this.conversations.updateTurn(input.turn.id, {
      modelCallId: completion.call.id,
      status: completion.content ? "awaiting_character_reply" : "model_failed",
      errorCode: completion.content ? null : completion.call.errorCode,
    });
    if (!completion.content) {
      await this.append({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turnId: input.turn.id,
        type: "action",
        content: "角色暂时没有回应（模型调用失败，可在设置中测试连接后重试）。",
        sourceRefId: completion.call.id,
        visibleToCharacterIds: input.turn.actorId ? [input.turn.actorId] : [],
        deduplicationKey: `model-call:${completion.call.id}:failure-feedback`,
      });
      return null;
    }

    input.observer?.onProgress?.({
      phase: "committing",
      turnId: input.turn.id,
      characterId: input.character.identity.id,
    });

    let parsed: z.infer<typeof RoleOutputSchema>;
    let promotedPersonalityDescription: string | null = null;
    try {
      const rawOutput = parseJsonContent(completion.content);
      if (shouldPromotePersonality) {
        const promotingOutput = PromotingRoleOutputSchema.parse(rawOutput);
        parsed = promotingOutput;
        promotedPersonalityDescription = promotingOutput.personalityProfile;
      } else {
        parsed = RoleOutputSchema.parse(rawOutput);
      }
    } catch {
      await this.modelCalls.complete({
        id: completion.call.id,
        status: "failed",
        responseContent: completion.content,
        usage: completion.call.usage,
        errorCode: "MODEL_OUTPUT_INVALID",
      });
      await this.conversations.updateTurn(input.turn.id, { status: "model_failed", errorCode: "MODEL_OUTPUT_INVALID" });
      await this.append({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turnId: input.turn.id,
        type: "action",
        content: "角色暂时没有回应（模型输出未通过结构校验）。",
        sourceRefId: completion.call.id,
        visibleToCharacterIds: input.turn.actorId ? [input.turn.actorId] : [],
        deduplicationKey: `model-call:${completion.call.id}:invalid-output-feedback`,
      });
      return null;
    }
    if (promotedPersonalityDescription) {
      try {
        const worldTime = (await this.runtime.getActiveSnapshot(input.lifeId)).clock.worldTime;
        const sourceFacetKeys = input.character.facets
          .map((facet) => facet.facetKey)
          .filter((facetKey) => facetKey !== "personality.narrative");
        await this.database.transaction(async (transaction) => {
          const session = transaction as unknown as DatabaseSession;
          const materialized = await new CharacterFacetRepository(session).materialize({
            characterId: input.character.identity.id,
            facetKey: "personality.narrative",
            payload: NarrativePersonalityFacetPayloadSchema.parse({
              description: promotedPersonalityDescription,
              sourceFacetKeys,
              modelCallId: completion.call.id,
              status: "materialized",
            }),
            generatorVersion: NARRATIVE_PERSONALITY_GENERATOR_VERSION,
            subSeed: `model-call:${completion.call.id}`,
            basisComponentKeys: [],
            basisDomainKeys: [],
            materializedBy: "simulation",
            materializedAtWorldTime: worldTime,
          });
          const personality = NarrativePersonalityFacetPayloadSchema.parse(materialized.record.payload);
          const profile = await new CharacterStateRepository(session).updateExpressionNotes(
            input.character.identity.id,
            personality.description,
          );
          if (!profile) throw new Error("重要人物升格后无法保存自然语言人格资料");
        });
      } catch {
        await this.modelCalls.complete({
          id: completion.call.id,
          status: "failed",
          responseContent: completion.content,
          usage: completion.call.usage,
          errorCode: "PERSONALITY_PROMOTION_COMMIT_FAILED",
        });
        await this.conversations.updateTurn(input.turn.id, {
          status: "model_failed",
          errorCode: "PERSONALITY_PROMOTION_COMMIT_FAILED",
          modelCallId: completion.call.id,
        });
        return null;
      }
    }
    await this.synchronizeActionMessages(input.lifeId, input.conversationId);
    await this.modelCalls.complete({
      id: completion.call.id,
      status: "succeeded",
      responseContent: parsed.reply,
      responseIntentKey: parsed.intentKey,
      usage: completion.call.usage,
    });
    try {
      return await this.commitRoleOutput({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turn: input.turn,
        character: input.character,
        perception: input.perception ?? null,
        modelCallId: completion.call.id,
        parsed,
      });
    } catch {
      await this.conversations.updateTurn(input.turn.id, {
        status: "model_failed",
        errorCode: "ROLE_OUTPUT_COMMIT_FAILED",
        modelCallId: completion.call.id,
      });
      return null;
    }
  }

  private async executeIntent(input: {
    lifeId: string;
    conversationId: string;
    turn: ConversationTurn;
    character: DevelopmentCharacterSnapshot;
    perception: PerceptionSnapshot | null;
    intentKey: string;
    modelCallId: string;
  }) {
    if (!input.perception?.permittedIntentKeys.includes(input.intentKey) || input.intentKey !== "seek_safety") {
      await this.append({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turnId: input.turn.id,
        type: "action",
        content: `角色提出的意图“${input.intentKey}”不在本轮允许目录中，未执行。`,
        sourceRefId: input.modelCallId,
        visibleToCharacterIds: [input.character.identity.id],
        deduplicationKey: `model-call:${input.modelCallId}:intent-rejected`,
      });
      return null;
    }
    try {
      const capability = (key: string) =>
        input.character.bodyCapabilities.find((item) => item.key === key)?.factor ?? 0;
      const canRun = capability("locomotion") >= 0.75
        && capability("left_leg_support") >= 0.75
        && capability("right_leg_support") >= 0.75;
      const movementMode = canRun ? "run" : "walk";
      const action = await this.movement.start(input.lifeId, {
        actorId: input.character.identity.id,
        idempotencyKey: `intent:${input.modelCallId}:seek-safety`,
        mode: movementMode,
        effort: "focused",
        target: { xMeters: 8.8, yMeters: 1.2 },
        waypoints: [],
      });
      await this.conversations.updateTurn(input.turn.id, { actionId: action.id, status: "action_started" });
      await this.append({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turnId: input.turn.id,
        type: "action",
        content: `受控意图 seek_safety 已通过程序校验；程序按当前身体能力选择${movementMode === "run" ? "跑步" : "步行"}，角色开始前往第一房间登记的开阔区域。`,
        sourceRefId: action.id,
        visibleToCharacterIds: [input.character.identity.id],
        deduplicationKey: `action:${action.id}:started`,
      });
      return action;
    } catch (error) {
      await this.append({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turnId: input.turn.id,
        type: "action",
        content: `受控意图未能执行：${error instanceof Error ? error.message : "程序校验失败"}`,
        sourceRefId: input.modelCallId,
        visibleToCharacterIds: [input.character.identity.id],
        deduplicationKey: `model-call:${input.modelCallId}:intent-failed`,
      });
      return null;
    }
  }

  private async translateCommand(lifeId: string, conversationId: string, turn: ConversationTurn) {
    const request: ModelCompletionRequest = {
      pipeline: "action_translator",
      continuityKey: "first-room:action-translator:v1",
      system: "只把输入翻译成第一房间受控行动候选，不判断成功，不补坐标，不输出解释。只输出 JSON。",
      stableCharacterContext: { actionCatalogVersion: 1 },
      history: [],
      tailContext: { content: turn.requestContent },
      outputContract: {
        allowedActionKeys: [
          "walk_to", "run_to", "face_to", "look_at", "pick_up", "put_down", "move_object_to",
          "open_entity", "close_entity", "search_container", "manipulate_mechanism", "wait_for", "stop_action",
        ],
      },
      temperature: 0,
      maxTokens: 200,
    };
    const completion = await this.modelCompletion({
      lifeId,
      conversationId,
      turnId: turn.id,
      request,
      idempotencyKey: `translator:${turn.id}`,
    });
    if (!completion.content) return null;
    try {
      return ConversationActionCandidateSchema.parse(parseJsonContent(completion.content));
    } catch {
      await this.modelCalls.complete({
        id: completion.call.id,
        status: "failed",
        responseContent: completion.content,
        usage: completion.call.usage,
        errorCode: "TRANSLATOR_OUTPUT_INVALID",
      });
      return null;
    }
  }

  private async resolveCommand(lifeId: string, conversationId: string, turn: ConversationTurn) {
    const deterministic = parseDeterministicCommand(turn.requestContent);
    if (deterministic.kind === "matched") return deterministic.candidate;
    if (deterministic.kind === "disabled") {
      await this.append({
        lifeId,
        conversationId,
        turnId: turn.id,
        type: "action",
        content: `行动 ${deterministic.actionKey} 已登记但未在第一房间启用。`,
        visibleToCharacterIds: turn.targetCharacterId ? [turn.targetCharacterId] : [],
        deduplicationKey: `turn:${turn.id}:action-not-enabled`,
      });
      await this.conversations.updateTurn(turn.id, { status: "rejected", errorCode: "ACTION_NOT_ENABLED", completedAt: new Date().toISOString() });
      return null;
    }
    const translated = await this.translateCommand(lifeId, conversationId, turn);
    if (!translated) {
      await this.append({
        lifeId,
        conversationId,
        turnId: turn.id,
        type: "action",
        content: "未识别到唯一、合法的第一房间行动，世界没有发生变化。",
        visibleToCharacterIds: turn.targetCharacterId ? [turn.targetCharacterId] : [],
        deduplicationKey: `turn:${turn.id}:command-unrecognized`,
      });
      await this.conversations.updateTurn(turn.id, { status: "rejected", errorCode: "COMMAND_UNRECOGNIZED", completedAt: new Date().toISOString() });
    }
    return translated;
  }

  private async runDirectCommand(lifeId: string, conversationId: string, turn: ConversationTurn, actorId: string) {
    const candidate = await this.resolveCommand(lifeId, conversationId, turn);
    if (!candidate) return null;
    try {
      const action = await this.executeCandidate({ lifeId, turn, actorId, candidate, effort: "focused" });
      await this.conversations.updateTurn(turn.id, { actionId: action.id, status: "action_started" });
      await this.append({
        lifeId,
        conversationId,
        turnId: turn.id,
        type: "action",
        content: this.actionStartText(action),
        sourceRefId: action.id,
        visibleToCharacterIds: [actorId],
        deduplicationKey: `action:${action.id}:started`,
      });
      return action;
    } catch (error) {
      const message = error instanceof Error ? error.message : "程序校验失败";
      await this.append({
        lifeId,
        conversationId,
        turnId: turn.id,
        type: "action",
        content: `行动未开始：${message}`,
        visibleToCharacterIds: [actorId],
        deduplicationKey: `turn:${turn.id}:action-rejected`,
      });
      await this.conversations.updateTurn(turn.id, { status: "rejected", errorCode: "ACTION_REJECTED", completedAt: new Date().toISOString() });
      return null;
    }
  }

  private async recordSpeech(input: {
    lifeId: string;
    turn: ConversationTurn;
    conversationId: string;
    speech: SpeechResponse;
    content: string;
    targetCharacterId?: string | null;
    generateReply: boolean;
    observer?: ConversationSubmitObserver;
  }) {
    const understood = input.speech.recipients.filter((recipient) => recipient.understoodSpeech);
    const characters = await this.characters(input.lifeId);
    const characterName = (characterId: string) =>
      characters.find((character) => character.identity.id === characterId)?.identity.name ?? "未知人物";
    await this.append({
      lifeId: input.lifeId,
      conversationId: input.conversationId,
      turnId: input.turn.id,
      type: "player",
      content: input.content,
      sourceRefId: input.speech.action.id,
      visibleToCharacterIds: understood.map((recipient) => recipient.characterId),
      deduplicationKey: `turn:${input.turn.id}:player-speech`,
    });
    const targetHeard = input.targetCharacterId
      ? understood.some((recipient) => recipient.characterId === input.targetCharacterId)
      : understood.length > 0;
    const understoodNames = understood.map((recipient) =>
      `${characterName(recipient.characterId)}（${recipient.evaluation.tier ?? "未知"}）`);
    const unclearNames = input.speech.recipients
      .filter((recipient) => recipient.heard && !recipient.understoodSpeech)
      .map((recipient) => `${characterName(recipient.characterId)}（${recipient.evaluation.tier ?? "未知"}）`);
    const unheardNames = input.speech.recipients
      .filter((recipient) => !recipient.heard)
      .map((recipient) => characterName(recipient.characterId));
    const hearingDetails = [
      understoodNames.length ? `听清：${understoodNames.join("、")}` : "听清：无人",
      unclearNames.length ? `听见但没听清：${unclearNames.join("、")}` : null,
      unheardNames.length ? `没听见：${unheardNames.join("、")}` : null,
    ].filter((value): value is string => Boolean(value)).join("；");
    await this.append({
      lifeId: input.lifeId,
      conversationId: input.conversationId,
      turnId: input.turn.id,
      type: "action",
      content: `说话已发出；${hearingDetails}。`,
      sourceRefId: input.speech.action.id,
      visibleToCharacterIds: [
        ...(input.turn.actorId ? [input.turn.actorId] : []),
        ...understood.map((recipient) => recipient.characterId),
      ],
      deduplicationKey: `turn:${input.turn.id}:hearing-feedback`,
    });
    if (!targetHeard) {
      await this.conversations.updateTurn(input.turn.id, { status: "completed", errorCode: "TARGET_DID_NOT_HEAR", completedAt: new Date().toISOString() });
      return;
    }
    const targetPerception = input.targetCharacterId
      ? understood.find((recipient) => recipient.characterId === input.targetCharacterId)?.perception?.snapshot
      : understood[0]?.perception?.snapshot;
    if (targetPerception) {
      await this.conversations.updateTurn(input.turn.id, { perceptionSnapshotId: targetPerception.id });
    }
    if (!input.generateReply) return;
    const recipients = understood
      .filter((recipient) => !input.targetCharacterId || recipient.characterId === input.targetCharacterId)
      .map((recipient) => ({
        recipient,
        character: characters.find((character) => character.identity.id === recipient.characterId),
      }))
      .filter((item): item is typeof item & { character: DevelopmentCharacterSnapshot } =>
        Boolean(item.character?.control.controlMode === "autonomous"));
    await Promise.all(recipients.map(({ recipient, character }) =>
      this.roleReply({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turn: input.turn,
        character,
        perception: recipient.perception?.snapshot ?? null,
        formalResult: { speechUnderstood: true, actionDecision: null },
        ...(input.observer ? { observer: input.observer } : {}),
      })));
    if (recipients.length === 0) {
      await this.conversations.updateTurn(input.turn.id, { status: "completed", completedAt: new Date().toISOString() });
    }
  }

  private async runCharacterRequest(input: {
    lifeId: string;
    conversationId: string;
    turn: ConversationTurn;
    speech: SpeechResponse;
    targetCharacterId: string;
    decisionMode: "character_autonomous" | "developer_forced";
    observer?: ConversationSubmitObserver;
  }) {
    await this.recordSpeech({
      ...input,
      content: input.turn.requestContent,
      generateReply: false,
    });
    const heard = input.speech.recipients.find((recipient) =>
      recipient.characterId === input.targetCharacterId && recipient.understoodSpeech);
    if (!heard) return;
    const character = (await this.characters(input.lifeId)).find((item) => item.identity.id === input.targetCharacterId);
    if (!character || character.control.controlMode !== "autonomous") {
      await this.conversations.updateTurn(input.turn.id, { status: "rejected", errorCode: "TARGET_NOT_AUTONOMOUS", completedAt: new Date().toISOString() });
      return;
    }
    const candidate = await this.resolveCommand(input.lifeId, input.conversationId, input.turn);
    if (!candidate) {
      await this.roleReply({
        lifeId: input.lifeId,
        conversationId: input.conversationId,
        turn: input.turn,
        character,
        perception: heard.perception?.snapshot ?? null,
        formalResult: { speechUnderstood: true, requestRecognized: false, actionStarted: false },
        ...(input.observer ? { observer: input.observer } : {}),
      });
      return;
    }
    const decision = decideCharacterRequest({
      lifeId: input.lifeId,
      turnId: input.turn.id,
      actorId: character.identity.id,
      requestContent: input.turn.requestContent,
      tendencies: character.decisionTendencies,
      mode: input.decisionMode,
    });
    for (const receipt of decision.receipts) await this.decisions.create(receipt);
    let action: RunningAction | null = null;
    if (decision.accepted) {
      try {
        action = await this.executeCandidate({
          lifeId: input.lifeId,
          turn: input.turn,
          actorId: character.identity.id,
          candidate,
          effort: decision.effort,
        });
        await this.conversations.updateTurn(input.turn.id, { actionId: action.id, status: "action_started" });
      } catch (error) {
        await this.append({
          lifeId: input.lifeId,
          conversationId: input.conversationId,
          turnId: input.turn.id,
          type: "action",
          content: `角色愿意执行，但硬条件未通过：${error instanceof Error ? error.message : "程序校验失败"}`,
          visibleToCharacterIds: [character.identity.id],
          deduplicationKey: `turn:${input.turn.id}:hard-condition-failed`,
        });
      }
    }
    await this.append({
      lifeId: input.lifeId,
      conversationId: input.conversationId,
      turnId: input.turn.id,
      type: "action",
      content: action
        ? `${input.decisionMode === "developer_forced" ? "开发强制模式已跳过意愿判断；" : "角色接受请求；"}以 ${decision.effort} 投入开始行动，当前仍是进行中。`
        : decision.accepted
          ? "角色接受请求，但行动没有通过世界硬条件，未开始。"
          : "角色拒绝了这项请求，行动没有开始。",
      sourceRefId: action?.id ?? null,
      visibleToCharacterIds: [character.identity.id],
      deduplicationKey: action
        ? `action:${action.id}:started`
        : `turn:${input.turn.id}:decision-result`,
    });
    await this.roleReply({
      lifeId: input.lifeId,
      conversationId: input.conversationId,
      turn: input.turn,
      character,
      perception: heard.perception?.snapshot ?? null,
      formalResult: {
        speechUnderstood: true,
        requestRecognized: true,
        accepted: decision.accepted,
        effort: decision.accepted ? decision.effort : null,
        actionStarted: Boolean(action),
        actionId: action?.id ?? null,
      },
      ...(input.observer ? { observer: input.observer } : {}),
    });
  }

  public async submit(lifeId: string, request: SubmitConversationEntryRequest, observer?: ConversationSubmitObserver) {
    const input = SubmitConversationEntryRequestSchema.parse(request);
    if (input.entryType === "map_speech") {
      const speaker = (await this.characters(lifeId)).find((character) => character.identity.id === input.actorId);
      if (!speaker) throw new SimulationRuntimeError("not_found", "发声者不属于这个人生");
      if (speaker.control.controlMode !== "player_direct") {
        throw new SimulationRuntimeError("conflict", "地图输入栏只能提交玩家自己的发声");
      }
    }
    const { thread, turn, duplicate } = await this.createTurn(lifeId, input);
    observer?.onProgress?.({ phase: "accepted", turnId: turn.id, characterId: null });
    if (duplicate && turn.status !== "processing") {
      return { turn, snapshot: await this.snapshot(lifeId) };
    }
    if (this.activeTurnProcessors.has(turn.id)) {
      return { turn, snapshot: await this.snapshot(lifeId) };
    }
    this.activeTurnProcessors.add(turn.id);
    const commitPauseReason = `system_commit:${turn.id}`;
    let pauseWasSet = false;
    try {
    await this.runtime.setAutomaticPauseReason(lifeId, commitPauseReason, true);
    pauseWasSet = true;
    if (input.entryType === "map_click") {
      await this.append({
        lifeId,
        conversationId: thread.id,
        turnId: turn.id,
        type: "player",
        content: `地图目标：${input.mode} 到 (${input.target.xMeters.toFixed(2)}, ${input.target.yMeters.toFixed(2)})${input.waypoints.length ? `，途经 ${input.waypoints.length} 个人工路点` : ""}。`,
        visibleToCharacterIds: [],
        deduplicationKey: `turn:${turn.id}:player-command`,
      });
      try {
        const action = await this.movement.start(lifeId, {
          actorId: input.actorId,
          idempotencyKey: `conversation:${turn.id}:map-click`,
          mode: input.mode,
          effort: input.effort,
          target: input.target,
          waypoints: input.waypoints,
        }, { playerFeedback: "silent" });
        await this.conversations.updateTurn(turn.id, { actionId: action.id, status: "action_started" });
      } catch (error) {
        const message = error instanceof Error ? error.message : "地图移动未通过程序校验";
        await this.conversations.updateTurn(turn.id, { status: "rejected", errorCode: "MAP_MOVEMENT_REJECTED" });
        await this.append({
          lifeId,
          conversationId: thread.id,
          turnId: turn.id,
          type: "action",
          content: `地图移动未执行：${message}`,
          visibleToCharacterIds: [input.actorId],
          deduplicationKey: `turn:${turn.id}:action-rejected`,
        });
      }
    } else if (input.entryType === "direct_command") {
      await this.append({
        lifeId,
        conversationId: thread.id,
        turnId: turn.id,
        type: "player",
        content: input.content,
        visibleToCharacterIds: [],
        deduplicationKey: `turn:${turn.id}:player-command`,
      });
      await this.runDirectCommand(lifeId, thread.id, turn, input.actorId);
    } else {
      observer?.onProgress?.({ phase: "perceiving", turnId: turn.id, characterId: null });
      const speech = await this.perception.speak(lifeId, {
        actorId: input.actorId,
        idempotencyKey: `conversation-speech:${turn.id}`,
        content: input.content,
        volume: input.volume,
      });
      if (input.entryType === "character_request") {
        await this.runCharacterRequest({
          lifeId,
          conversationId: thread.id,
          turn,
          speech,
          targetCharacterId: input.targetCharacterId,
          decisionMode: input.decisionMode,
          ...(observer ? { observer } : {}),
        });
      } else {
        await this.recordSpeech({
          lifeId,
          conversationId: thread.id,
          turn,
          speech,
          content: input.content,
          targetCharacterId: input.targetCharacterId,
          generateReply: true,
          ...(observer ? { observer } : {}),
        });
      }
    }
    const latest = await this.conversations.findTurnById(lifeId, turn.id);
    return { turn: latest ?? turn, snapshot: await this.snapshot(lifeId) };
    } catch (error) {
      const latest = await this.conversations.findTurnById(lifeId, turn.id);
      if (latest?.status === "processing") {
        await this.conversations.updateTurn(turn.id, {
          status: "rejected",
          errorCode: "TURN_PROCESSING_FAILED",
          completedAt: new Date().toISOString(),
        });
      }
      throw error;
    } finally {
      this.activeTurnProcessors.delete(turn.id);
      if (pauseWasSet) await this.runtime.setAutomaticPauseReason(lifeId, commitPauseReason, false);
    }
  }

  public async cancelModelByTurnIdempotencyKey(lifeId: string, turnIdempotencyKey: string) {
    const turn = await this.conversations.findTurnByIdempotencyKey(lifeId, turnIdempotencyKey);
    if (!turn) return { cancelled: false, turnId: null };
    const controller = this.activeModelControllers.get(turn.id);
    if (!controller) return { cancelled: false, turnId: turn.id };
    controller.abort();
    return { cancelled: true, turnId: turn.id };
  }

  public async recordExternalSpeech(lifeId: string, request: StartSpeechRequest, speech: SpeechResponse) {
    const input: SubmitConversationEntryRequest = {
      entryType: "map_speech",
      actorId: request.actorId,
      idempotencyKey: `external-speech:${request.idempotencyKey}`,
      content: request.content,
      volume: request.volume,
      targetCharacterId: null,
    };
    const { thread, turn, duplicate } = await this.createTurn(lifeId, input);
    if (!duplicate) await this.recordSpeech({
      lifeId,
      conversationId: thread.id,
      turn,
      speech,
      content: request.content,
      generateReply: true,
    });
  }

  public async recordWorldAlert(lifeId: string, alert: WorldAlertResponse) {
    if (!alert.created) return;
    const thread = await this.conversations.ensureThread(lifeId);
    await this.synchronizeActionMessages(lifeId, thread.id);
    const characters = await this.characters(lifeId);
    for (const { actorId, perception } of alert.perceptions) {
      const idempotencyKey = `world-alert:${alert.soundEvent.id}:${actorId}`;
      let turn = await this.conversations.findTurnByIdempotencyKey(lifeId, idempotencyKey);
      if (turn) continue;
      turn = await this.conversations.createTurn({
        conversationId: thread.id,
        lifeId,
        idempotencyKey,
        entryType: "world_perception",
        actorId,
        requestContent: "",
        requestPayload: { soundEventId: alert.soundEvent.id, perceptionSnapshotId: perception.snapshot.id },
      });
      const facts = [
        ...perception.snapshot.audibleFacts.flatMap((fact) => fact.facts),
        ...perception.snapshot.visibleFacts.flatMap((fact) => fact.facts),
      ];
      await this.append({
        lifeId,
        conversationId: thread.id,
        turnId: turn.id,
        type: "world",
        content: facts.length ? facts.join("；") : "角色感知到第一房间警报。",
        sourceRefId: alert.soundEvent.id,
        visibleToCharacterIds: [actorId],
        deduplicationKey: `turn:${turn.id}:world-perception`,
        worldTime: perception.snapshot.worldTime,
      });
      await this.conversations.updateTurn(turn.id, { perceptionSnapshotId: perception.snapshot.id, status: "awaiting_character_reply" });
      const character = characters.find((item) => item.identity.id === actorId);
      if (character?.control.controlMode === "autonomous") {
        await this.roleReply({
          lifeId,
          conversationId: thread.id,
          turn,
          character,
          perception: perception.snapshot,
          formalResult: { worldAlert: true, sourceEventId: alert.soundEvent.id },
        });
      } else {
        await this.conversations.updateTurn(turn.id, { status: "completed", completedAt: new Date().toISOString() });
      }
    }
  }

  public async retryRoleReply(lifeId: string, turnId: string, retryKey: string) {
    const turn = await this.conversations.findTurnById(lifeId, turnId);
    if (!turn) throw new SimulationRuntimeError("not_found", "没有找到要重试的会话回合");
    if (turn.status !== "model_failed") throw new SimulationRuntimeError("conflict", "只有模型失败回合可以重试角色回复");
    const characterId = turn.targetCharacterId ?? turn.actorId;
    if (!characterId) throw new SimulationRuntimeError("conflict", "失败回合没有角色目标");
    const character = (await this.characters(lifeId)).find((item) => item.identity.id === characterId);
    if (!character) throw new SimulationRuntimeError("not_found", "角色不存在");
    const perception = turn.perceptionSnapshotId
      ? await new PerceptionSnapshotRepository(this.database).findById(turn.perceptionSnapshotId)
      : null;
    if (["CHARACTER_SPEECH_BLOCKED", "ROLE_OUTPUT_COMMIT_FAILED"].includes(turn.errorCode ?? "") && turn.modelCallId) {
      const originalCall = await this.modelCalls.findById(turn.modelCallId);
      if (originalCall?.status === "succeeded" && originalCall.responseContent) {
        const parsed = RoleOutputSchema.parse({
          reply: originalCall.responseContent,
          intentKey: originalCall.responseIntentKey,
        });
        await this.commitRoleOutput({
          lifeId,
          conversationId: turn.conversationId,
          turn,
          character,
          perception,
          modelCallId: originalCall.id,
          parsed,
        });
        return this.snapshot(lifeId);
      }
    }
    await this.roleReply({
      lifeId,
      conversationId: turn.conversationId,
      turn,
      character,
      perception,
      formalResult: { retryOfCommittedTurn: true, actionId: turn.actionId, originalStatus: turn.status },
      retryKey,
    });
    return this.snapshot(lifeId);
  }
}
