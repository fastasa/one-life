import {
  WorldHistorySchema,
  WorldHistoryTargetSchema,
  type WorldHistory,
  type WorldHistoryTarget,
} from "../../../shared/contracts/worldEvent";
import type { DatabaseSession } from "../../infrastructure/db/client";
import { renderCharacterExperienceFact } from "../../modules/simulation/characters/events/characterExperienceRenderer";
import { CharacterRepository } from "../../modules/simulation/characters/repositories/characterRepository";
import { CharacterRelationshipEvidenceRepository } from "../../modules/simulation/characters/repositories/characterRelationshipEvidenceRepository";
import { EntityOwnershipRepository } from "../../modules/simulation/characters/repositories/entityOwnershipRepository";
import { asCharacterEventRecord, WorldEventRepository } from "../../modules/simulation/characters/repositories/worldEventRepository";
import { WorldEntityRepository } from "../../modules/simulation/entities/repositories/worldEntityRepository";
import { SimulationRuntimeError } from "../../modules/simulation/runtime/simulationRuntimeCoordinator";
import { getRoomTemplate } from "../../modules/simulation/world/roomTemplateCatalog";
import { RoomRepository } from "../../modules/simulation/world/repositories/roomRepository";
import { WorldHistoryAccessPolicy } from "./worldHistoryAccessPolicy";

export class WorldHistoryService {
  public constructor(private readonly database: DatabaseSession) {}

  public async search(input: {
    lifeId: string;
    observerCharacterId: string;
    target: WorldHistoryTarget;
    observedAtWorldTime: string;
  }): Promise<WorldHistory> {
    const target = WorldHistoryTargetSchema.parse(input.target);
    const access = await new WorldHistoryAccessPolicy(this.database).authorizeBasic({
      lifeId: input.lifeId,
      observerCharacterId: input.observerCharacterId,
      target,
    });
    const characters = await new CharacterRepository(this.database).findAllInLife(input.lifeId);
    const characterNames = new Map(characters.map((character) => [character.id, character.name]));
    if (!characterNames.has(input.observerCharacterId)) {
      throw new SimulationRuntimeError("not_found", "查询者不属于这个人生");
    }

    const repository = new WorldEventRepository(this.database);
    let displayName: string;
    let events;
    let relationships: Array<{
      otherCharacterId: string;
      otherDisplayName: string;
      status: "possible" | "established";
      strength: number;
      familiarity: number;
      evidenceKinds: string[];
    }> = [];
    let ownership: Array<{
      ownerCharacterId: string;
      ownerDisplayName: string;
      ownershipKind: "owned" | "borrowed";
      startedAtWorldTime: string;
      endedAtWorldTime: string | null;
    }> = [];

    if (target.kind === "object") {
      const worldEntities = new WorldEntityRepository(this.database);
      const entityId = await worldEntities.findEntityIdByInstanceKey(input.lifeId, target.objectKey);
      if (!entityId) throw new SimulationRuntimeError("not_found", "没有找到这件物品");
      const aggregate = (await worldEntities.findByLifeId(input.lifeId))
        .find((candidate) => candidate.entity.id === entityId);
      if (!aggregate || aggregate.entity.lifecycle !== "active" || aggregate.definition.data.kind === "character") {
        throw new SimulationRuntimeError("not_found", "这件物品当前不能被查询");
      }
      displayName = aggregate.definition.data.displayName;
      events = await repository.listByEntity(entityId);
      ownership = (await new EntityOwnershipRepository(this.database).listByEntity(entityId)).map((period) => {
        const ownerDisplayName = characterNames.get(period.ownerCharacterId);
        if (!ownerDisplayName) throw new Error(`所有权账本引用了不存在的人物：${period.ownerCharacterId}`);
        return {
          ownerCharacterId: period.ownerCharacterId,
          ownerDisplayName,
          ownershipKind: period.ownershipKind as "owned" | "borrowed",
          startedAtWorldTime: new Date(period.startedAtWorldTime).toISOString(),
          endedAtWorldTime: period.endedAtWorldTime ? new Date(period.endedAtWorldTime).toISOString() : null,
        };
      });
    } else if (target.kind === "character") {
      displayName = characterNames.get(target.characterId) ?? "";
      if (!displayName) throw new SimulationRuntimeError("not_found", "没有找到这个人物");
      events = await repository.listWorldEventsByCharacter(target.characterId);
      const rows = await new CharacterRelationshipEvidenceRepository(this.database)
        .listRelationshipsForCharacter(target.characterId);
      relationships = rows.map((row) => {
        const otherCharacterId = row.leftCharacterId === target.characterId
          ? row.rightCharacterId
          : row.leftCharacterId;
        const otherDisplayName = characterNames.get(otherCharacterId);
        if (!otherDisplayName) throw new Error(`关系状态引用了不存在的人物：${otherCharacterId}`);
        return {
          otherCharacterId,
          otherDisplayName,
          status: row.status as "possible" | "established",
          strength: row.strength,
          familiarity: row.familiarity,
          evidenceKinds: row.evidenceKinds,
        };
      });
    } else {
      const room = await new RoomRepository(this.database).findByIdInLife(target.roomId, input.lifeId);
      if (!room) throw new SimulationRuntimeError("not_found", "没有找到这个地点");
      displayName = getRoomTemplate(room.templateKey).displayName;
      events = await repository.listByPlace(room.id);
    }

    return WorldHistorySchema.parse({
      target,
      displayName,
      access,
      events: events.slice(-200).map((event) => {
        const actorDisplayName = characterNames.get(event.fact.actorCharacterId);
        if (!actorDisplayName) throw new Error(`世界事件 ${event.id} 的主要人物不存在`);
        const generated = asCharacterEventRecord(event);
        return {
          eventId: event.id,
          actionKey: event.fact.actionKey,
          occurredAtWorldTime: event.fact.occurredAtWorldTime,
          actorCharacterId: event.fact.actorCharacterId,
          actorDisplayName,
          summary: generated ? renderCharacterExperienceFact({
            event: generated,
            targetName: actorDisplayName,
            observedAtWorldTime: input.observedAtWorldTime,
          }) : event.fact.summary,
          sourceKind: event.sourceKind,
          status: "active" as const,
        };
      }),
      relationships,
      ownership,
    });
  }
}
