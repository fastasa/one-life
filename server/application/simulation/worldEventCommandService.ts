import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import {
  AuthoredWorldEventRequestSchema,
  WorldEventFactSchema,
  type AuthoredWorldEventRequest,
  type WorldEventFact,
  type WorldEventRecord,
} from "../../../shared/contracts/worldEvent";
import type { RunningAction } from "../../../shared/contracts/simulation";
import type { SceneObjectRuntimeState } from "../../../shared/contracts/scene";
import type { CharacterEventSkeleton } from "../../../shared/contracts/characterEvent";
import type { AppDatabase, DatabaseSession } from "../../infrastructure/db/client";
import {
  simulationCharacterRelationshipEvidence,
  simulationCharacterRelationships,
  simulationCharacterFacets,
  simulationCharacterFacetKnowledge,
  simulationEntityOwnershipPeriods,
  simulationWorldEventRevisions,
} from "../../infrastructure/db/schema";
import { characterEventObjectReferences } from "../../../shared/contracts/characterEvent";
import { CharacterRepository } from "../../modules/simulation/characters/repositories/characterRepository";
import { EntityOwnershipRepository } from "../../modules/simulation/characters/repositories/entityOwnershipRepository";
import { CharacterRelationshipEvidenceRepository } from "../../modules/simulation/characters/repositories/characterRelationshipEvidenceRepository";
import {
  asCharacterEventRecord,
  characterEventPeriod,
  WorldEventRepository,
} from "../../modules/simulation/characters/repositories/worldEventRepository";
import { WorldEntityRepository } from "../../modules/simulation/entities/repositories/worldEntityRepository";
import { RoomRepository } from "../../modules/simulation/world/repositories/roomRepository";

type Session = AppDatabase | DatabaseSession;

const runtimeActionProjection: Readonly<Record<string, { actionKey: string; verb: string; outcomeKey: string }>> = {
  pick_up: { actionKey: "object.pick_up", verb: "拿起了", outcomeKey: "acquired" },
  put_down: { actionKey: "object.put_down", verb: "放下了", outcomeKey: "placed" },
  search_container: { actionKey: "object.search", verb: "搜查了", outcomeKey: "searched" },
  manipulate_mechanism: { actionKey: "object.operate", verb: "操作了", outcomeKey: "activated" },
  move_object_to: { actionKey: "object.move", verb: "移动了", outcomeKey: "moved" },
  carry_to: { actionKey: "object.carry", verb: "搬运了", outcomeKey: "moved" },
  open_entity: { actionKey: "object.open", verb: "打开了", outcomeKey: "opened" },
  close_entity: { actionKey: "object.close", verb: "关上了", outcomeKey: "closed" },
  equip_item: { actionKey: "object.wear", verb: "穿戴了", outcomeKey: "equipped" },
  unequip_item: { actionKey: "object.remove", verb: "取下了", outcomeKey: "removed" },
  stow_item: { actionKey: "object.store", verb: "收起了", outcomeKey: "stored" },
  take_out_item: { actionKey: "object.retrieve", verb: "取出了", outcomeKey: "retrieved" },
};

const generatedOwnershipEffects = (skeleton: CharacterEventSkeleton): WorldEventFact["effects"] => {
  const entity = characterEventObjectReferences(skeleton)
    .find((object) => object.referenceMode === "entity_instance" && object.entityId)?.entityId;
  if (!entity) return [];
  const participant = skeleton.participantReferences.find((item) =>
    ["owner", "recipient", "counterparty"].includes(item.role));
  const action = skeleton.actionRootKey;
  if (["object.buy", "object.receive", "object.recover"].includes(action)) return [{
    kind: "ownership_transfer",
    entityId: entity,
    previousOwnerCharacterId: participant?.characterId ?? null,
    nextOwnerCharacterId: skeleton.subjectCharacterId,
    ownershipKind: "owned",
  }];
  if (action === "object.borrow") return [{
    kind: "ownership_transfer", entityId: entity,
    previousOwnerCharacterId: participant?.characterId ?? null,
    nextOwnerCharacterId: skeleton.subjectCharacterId,
    ownershipKind: "borrowed",
  }];
  if (["object.sell", "object.give", "object.return"].includes(action) && participant) return [{
    kind: "ownership_transfer", entityId: entity,
    previousOwnerCharacterId: skeleton.subjectCharacterId,
    nextOwnerCharacterId: participant.characterId,
    ownershipKind: "owned",
  }];
  if (action === "object.lend" && participant) return [{
    kind: "ownership_transfer", entityId: entity,
    previousOwnerCharacterId: skeleton.subjectCharacterId,
    nextOwnerCharacterId: participant.characterId,
    ownershipKind: "borrowed",
  }];
  if (action === "object.lose") return [{
    kind: "ownership_transfer", entityId: entity,
    previousOwnerCharacterId: skeleton.subjectCharacterId,
    nextOwnerCharacterId: null,
    ownershipKind: "owned",
  }];
  return [];
};

export class WorldEventCommandService {
  public constructor(private readonly database: Session) {}

  private async inTransaction<T>(operation: (session: DatabaseSession) => Promise<T>): Promise<T> {
    if ("transaction" in this.database) {
      return this.database.transaction(async (transaction) => operation(transaction as unknown as DatabaseSession));
    }
    return operation(this.database);
  }

  private async validateFact(session: DatabaseSession, lifeId: string, fact: WorldEventFact) {
    const characters = await new CharacterRepository(session).findAllInLife(lifeId);
    const characterIds = new Set(characters.map((character) => character.id));
    for (const link of fact.characters) {
      if (!characterIds.has(link.characterId)) throw new Error(`世界事件引用了其他人生的人物：${link.characterId}`);
    }
    const rooms = await new RoomRepository(session).findAllInLife(lifeId);
    const roomIds = new Set(rooms.map((room) => room.id));
    for (const link of fact.places) {
      if (!roomIds.has(link.roomId)) throw new Error(`世界事件引用了其他人生的地点：${link.roomId}`);
    }
    const entities = await new WorldEntityRepository(session).findByLifeId(lifeId);
    const entityIds = new Set(entities.map((aggregate) => aggregate.entity.id));
    for (const link of fact.entities) {
      if (!entityIds.has(link.entityId)) throw new Error(`世界事件引用了其他人生的物件：${link.entityId}`);
    }
  }

  private async applyOwnership(session: DatabaseSession, lifeId: string, event: WorldEventRecord) {
    const ownership = new EntityOwnershipRepository(session);
    for (const effect of event.fact.effects) {
      if (effect.kind !== "ownership_transfer") continue;
      await ownership.transfer({
        lifeId,
        entityId: effect.entityId,
        previousOwnerCharacterId: effect.previousOwnerCharacterId,
        nextOwnerCharacterId: effect.nextOwnerCharacterId,
        ownershipKind: effect.ownershipKind,
        occurredAtWorldTime: event.fact.occurredAtWorldTime,
        eventId: event.id,
        validatePreviousOwner: event.sourceKind !== "generated_history",
      });
    }
  }

  private async rebuildOwnership(session: DatabaseSession, lifeId: string) {
    await session.delete(simulationEntityOwnershipPeriods).where(eq(simulationEntityOwnershipPeriods.lifeId, lifeId));
    for (const event of await new WorldEventRepository(session).listWorldEventsByLife(lifeId)) {
      await this.applyOwnership(session, lifeId, event);
    }
  }

  private async projectRelationships(session: DatabaseSession, lifeId: string, event: WorldEventRecord) {
    const relationships = new CharacterRelationshipEvidenceRepository(session);
    const characterIds = [...new Set(event.fact.characters.map((link) => link.characterId))];
    for (let left = 0; left < characterIds.length; left += 1) {
      for (let right = left + 1; right < characterIds.length; right += 1) {
        await relationships.remember({
          lifeId,
          firstCharacterId: characterIds[left]!,
          secondCharacterId: characterIds[right]!,
          evidenceKind: "established_shared_event",
          certainty: "established",
          strength: 50,
          firstEventId: event.id,
          secondEventId: event.id,
        });
      }
    }
    for (const effect of event.fact.effects) {
      if (effect.kind !== "ownership_transfer" || !effect.previousOwnerCharacterId || !effect.nextOwnerCharacterId
        || effect.previousOwnerCharacterId === effect.nextOwnerCharacterId) continue;
      await relationships.remember({
        lifeId,
        firstCharacterId: effect.previousOwnerCharacterId,
        secondCharacterId: effect.nextOwnerCharacterId,
        evidenceKind: "ownership_transfer",
        certainty: "established",
        strength: 75,
        firstEventId: event.id,
        secondEventId: event.id,
      });
    }
    for (const entity of event.fact.entities) {
      for (const other of await new WorldEventRepository(session).listByEntity(entity.entityId)) {
        if (other.id === event.id) continue;
        const overlap = other.startedAtWorldTime <= event.endedAtWorldTime
          && other.endedAtWorldTime >= event.startedAtWorldTime;
        for (const otherCharacterId of [...new Set(other.fact.characters.map((link) => link.characterId))]) {
          for (const characterId of characterIds) {
            if (otherCharacterId === characterId) continue;
            if (overlap && other.fact.actionKey === event.fact.actionKey) {
              await relationships.remember({
                lifeId, firstCharacterId: characterId, secondCharacterId: otherCharacterId,
                evidenceKind: "possible_shared_activity", certainty: "possible", strength: 20,
                firstEventId: event.id, secondEventId: other.id,
              });
            }
            const bothOwnership = event.fact.effects.some((effect) => effect.kind === "ownership_transfer" && effect.entityId === entity.entityId)
              && other.fact.effects.some((effect) => effect.kind === "ownership_transfer" && effect.entityId === entity.entityId);
            if (bothOwnership) {
              await relationships.remember({
                lifeId, firstCharacterId: characterId, secondCharacterId: otherCharacterId,
                evidenceKind: "shared_possession_history", certainty: "possible", strength: 10,
                firstEventId: event.id, secondEventId: other.id,
              });
            }
          }
        }
      }
    }
  }

  private async commitInSession(session: DatabaseSession, input: {
    id?: string;
    lifeId: string;
    sourceKind: WorldEventRecord["sourceKind"];
    sourceKey: string;
    fact: WorldEventFact;
    startedAtWorldTime: string;
    endedAtWorldTime: string;
    supersedesEventId?: string | null;
    revisionReason: string;
  }) {
    const repository = new WorldEventRepository(session);
    await repository.lockLifeGraph(input.lifeId);
    const fact = WorldEventFactSchema.parse(input.fact);
    await this.validateFact(session, input.lifeId, fact);
    const result = await repository.commit({ ...input, id: input.id ?? randomUUID(), fact });
    if (result.created) {
      if (result.record.fact.effects.some((effect) => effect.kind === "ownership_transfer")) {
        await this.rebuildOwnership(session, input.lifeId);
      }
      await this.projectRelationships(session, input.lifeId, result.record);
    }
    return result;
  }

  public async recordGeneratedCharacterEvent(input: {
    id: string;
    lifeId: string;
    subjectCharacterId: string;
    eventKey: string;
    skeleton: CharacterEventSkeleton;
    generatorVersion: string;
    subSeed: string;
    signature: string;
    rulesVersion: number;
    actorDisplayName: string;
  }) {
    return this.inTransaction(async (session) => {
      const period = characterEventPeriod(input.skeleton);
      const objectText = input.skeleton.object?.displayName ?? "这件事";
      const fact = WorldEventFactSchema.parse({
        schemaVersion: 1,
        actionKey: input.skeleton.actionRootKey,
        summary: `${input.actorDisplayName}${input.skeleton.actionLexeme.beforeObject}${objectText}${input.skeleton.actionLexeme.afterObject}`,
        actorCharacterId: input.subjectCharacterId,
        occurredAtWorldTime: input.skeleton.occurredAtWorldTime,
        outcomeKey: input.skeleton.outcomeKey,
        characters: [
          { characterId: input.subjectCharacterId, role: "actor" },
          ...input.skeleton.participantReferences.map((participant) => ({
            characterId: participant.characterId, role: participant.role,
          })),
        ],
        entities: characterEventObjectReferences(input.skeleton).flatMap((object) =>
          object.referenceMode === "entity_instance" && object.entityId
            ? [{ entityId: object.entityId, role: object.eventRole }]
            : []),
        places: [{ roomId: input.skeleton.place.roomId, role: "primary" }],
        effects: generatedOwnershipEffects(input.skeleton),
        provenance: {
          sourceKind: "generated_history",
          sourceReference: `${input.subjectCharacterId}:${input.eventKey}`,
          submittedBy: "simulation",
        },
        payload: {
          kind: "generated_character_experience",
          skeleton: input.skeleton,
          generatorVersion: input.generatorVersion,
          subSeed: input.subSeed,
          signature: input.signature,
          rulesVersion: input.rulesVersion,
        },
      });
      const result = await this.commitInSession(session, {
        id: input.id,
        lifeId: input.lifeId,
        sourceKind: "generated_history",
        sourceKey: `${input.subjectCharacterId}:${input.eventKey}`,
        fact,
        ...period,
        revisionReason: "生成并冻结人物经历事实",
      });
      const record = asCharacterEventRecord(result.record);
      if (!record) throw new Error("生成经历写入了错误的世界事件载荷");
      return { record, created: result.created };
    });
  }

  public async recordRuntimeAction(input: {
    lifeId: string;
    action: RunningAction;
    objectState: SceneObjectRuntimeState;
  }) {
    const projection = runtimeActionProjection[input.action.actionKey];
    if (!projection || input.action.status !== "completed") return null;
    return this.inTransaction(async (session) => {
      const actor = await new CharacterRepository(session).findByIdInLife(input.action.actorId, input.lifeId);
      if (!actor) throw new Error("完成行动的角色不属于这个人生");
      const aggregates = await new WorldEntityRepository(session).findByLifeId(input.lifeId);
      const aggregate = aggregates.find((candidate) => candidate.entity.instanceKey === input.objectState.objectKey);
      if (!aggregate) throw new Error(`完成行动引用的物件尚未进入世界实体真值：${input.objectState.objectKey}`);
      if (aggregate.definition.data.kind === "character") throw new Error("物件行动不能把角色主体当作物件");
      const displayName = aggregate.definition.data.displayName;
      const effects: WorldEventFact["effects"] = [{
        kind: "entity_state",
        entityId: aggregate.entity.id,
        objectKey: input.objectState.objectKey,
        stateVersion: input.objectState.stateVersion,
        state: input.objectState.state,
      }];
      if (input.objectState.locationProjection) effects.push({
        kind: "entity_location",
        entityId: aggregate.entity.id,
        objectKey: input.objectState.objectKey,
        roomId: input.objectState.roomId,
        projection: input.objectState.locationProjection,
      });
      const fact = WorldEventFactSchema.parse({
        schemaVersion: 1,
        actionKey: projection.actionKey,
        summary: `${actor.name}${projection.verb}${displayName}。`,
        actorCharacterId: actor.id,
        occurredAtWorldTime: input.action.endedAtWorldTime ?? input.action.lastAdvancedAtWorldTime,
        outcomeKey: projection.outcomeKey,
        characters: [{ characterId: actor.id, role: "actor" }],
        entities: [{ entityId: aggregate.entity.id, role: "target" }],
        places: [{ roomId: input.objectState.roomId, role: "primary" }],
        effects,
        provenance: { sourceKind: "runtime_action", sourceReference: input.action.id, submittedBy: "simulation" },
        payload: {
          kind: "runtime_action",
          runtimeActionId: input.action.id,
          runtimeActionKey: input.action.actionKey,
          objectKey: input.objectState.objectKey,
          reasonCode: input.action.reasonCode,
          rulesVersion: input.action.rulesVersion,
        },
      });
      return this.commitInSession(session, {
        lifeId: input.lifeId,
        sourceKind: "runtime_action",
        sourceKey: input.action.id,
        fact,
        startedAtWorldTime: input.action.startedAtWorldTime,
        endedAtWorldTime: input.action.endedAtWorldTime ?? input.action.lastAdvancedAtWorldTime,
        revisionReason: "真实模拟行动完成并与物件状态同事务提交",
      });
    });
  }

  public async recordAuthored(
    lifeId: string,
    request: AuthoredWorldEventRequest,
    supersedesEventId: string | null = null,
    deriveState = true,
  ) {
    const input = AuthoredWorldEventRequestSchema.parse(request);
    const fact = WorldEventFactSchema.parse({
      schemaVersion: 1,
      actionKey: input.actionKey,
      summary: input.summary,
      actorCharacterId: input.actorCharacterId,
      occurredAtWorldTime: input.occurredAtWorldTime,
      outcomeKey: input.outcomeKey,
      characters: [{ characterId: input.actorCharacterId, role: "actor" }, ...input.characterLinks],
      entities: input.entityLinks,
      places: input.placeLinks,
      effects: input.effects,
      provenance: { sourceKind: "authored", sourceReference: input.sourceKey, submittedBy: "developer" },
      payload: { kind: "authored", details: input.details, rulesVersion: 1 },
    });
    return this.inTransaction(async (session) => {
      if (deriveState) return this.commitInSession(session, {
        lifeId,
        sourceKind: "authored",
        sourceKey: input.sourceKey,
        fact,
        startedAtWorldTime: input.occurredAtWorldTime,
        endedAtWorldTime: input.occurredAtWorldTime,
        supersedesEventId,
        revisionReason: supersedesEventId ? "作者提交纠正后的替代事件" : "作者提交世界事件",
      });
      const repository = new WorldEventRepository(session);
      await repository.lockLifeGraph(lifeId);
      await this.validateFact(session, lifeId, fact);
      return repository.commit({
        id: randomUUID(), lifeId, sourceKind: "authored", sourceKey: input.sourceKey, fact,
        startedAtWorldTime: input.occurredAtWorldTime,
        endedAtWorldTime: input.occurredAtWorldTime,
        supersedesEventId,
        revisionReason: "作者提交纠正后的替代事件",
      });
    });
  }

  private async rebuildDerivedState(session: DatabaseSession, lifeId: string) {
    await session.delete(simulationEntityOwnershipPeriods).where(eq(simulationEntityOwnershipPeriods.lifeId, lifeId));
    await session.delete(simulationCharacterRelationshipEvidence).where(eq(simulationCharacterRelationshipEvidence.lifeId, lifeId));
    await session.delete(simulationCharacterRelationships).where(eq(simulationCharacterRelationships.lifeId, lifeId));
    const events = await new WorldEventRepository(session).listWorldEventsByLife(lifeId);
    for (const event of events) {
      await this.applyOwnership(session, lifeId, event);
      await this.projectRelationships(session, lifeId, event);
    }
  }

  private async invalidateGeneratedExperienceFacet(session: DatabaseSession, event: WorldEventRecord) {
    if (event.sourceKind !== "generated_history") return;
    await session.delete(simulationCharacterFacetKnowledge).where(and(
      eq(simulationCharacterFacetKnowledge.targetCharacterId, event.fact.actorCharacterId),
      eq(simulationCharacterFacetKnowledge.facetKey, "experience.known_events"),
    ));
    await session.delete(simulationCharacterFacets).where(and(
      eq(simulationCharacterFacets.characterId, event.fact.actorCharacterId),
      eq(simulationCharacterFacets.facetKey, "experience.known_events"),
    ));
  }

  public async correct(lifeId: string, eventId: string, request: AuthoredWorldEventRequest, reason: string) {
    return this.inTransaction(async (session) => {
      const repository = new WorldEventRepository(session);
      await repository.lockLifeGraph(lifeId);
      const current = await repository.findById(eventId);
      if (!current || current.lifeId !== lifeId || current.status !== "active") throw new Error("没有找到可纠正的活动世界事件");
      const replacement = await new WorldEventCommandService(session).recordAuthored(lifeId, {
        ...request,
        sourceKey: `${request.sourceKey}.revision.${current.revision + 1}`,
      }, current.id, false);
      const superseded = await repository.markSuperseded(current.id, current.revision);
      if (!superseded) throw new Error("世界事件已被并发修改，无法纠正");
      await session.insert(simulationWorldEventRevisions).values({
        id: randomUUID(), eventId: current.id, revision: current.revision + 1,
        operation: "corrected", fact: replacement.record.fact, reason, performedBy: "developer",
      });
      await this.invalidateGeneratedExperienceFacet(session, current);
      await this.rebuildDerivedState(session, lifeId);
      return replacement.record;
    });
  }

  public async retract(lifeId: string, eventId: string, reason: string) {
    return this.inTransaction(async (session) => {
      const repository = new WorldEventRepository(session);
      await repository.lockLifeGraph(lifeId);
      const current = await repository.findById(eventId);
      if (!current || current.lifeId !== lifeId || current.status !== "active") throw new Error("没有找到可撤销的活动世界事件");
      const retracted = await repository.retract(current.id, current.revision, reason, "developer");
      if (!retracted) throw new Error("世界事件已被并发修改，无法撤销");
      await this.invalidateGeneratedExperienceFacet(session, current);
      await this.rebuildDerivedState(session, lifeId);
      return retracted;
    });
  }
}
