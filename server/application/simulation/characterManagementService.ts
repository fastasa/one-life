import { and, asc, count, eq, inArray } from "drizzle-orm";

import type { AppDatabase, DatabaseSession } from "../../infrastructure/db/client";
import {
  lifeInstances,
  simulationCharacterGenerationAnchors,
  simulationCharacters,
  simulationWorldEventCharacters,
  worldEntities,
  worldEntityCharacterBindings,
  worldEntityLocations,
} from "../../infrastructure/db/schema";
import { SimulationRuntimeCoordinator, SimulationRuntimeError } from "../../modules/simulation/runtime/simulationRuntimeCoordinator";

export class CharacterManagementService {
  public constructor(
    private readonly database: AppDatabase,
    private readonly runtime: SimulationRuntimeCoordinator,
  ) {}

  public async list(lifeId: string, offset: number, limit: number) {
    const countRows = await this.database.select({ value: count() })
      .from(simulationCharacters)
      .innerJoin(
        simulationCharacterGenerationAnchors,
        eq(simulationCharacterGenerationAnchors.characterId, simulationCharacters.id),
      )
      .where(eq(simulationCharacters.lifeId, lifeId));
    const total = countRows[0]?.value ?? 0;
    const rows = await this.database.select({
      id: simulationCharacters.id,
      name: simulationCharacters.name,
      creationMode: simulationCharacters.creationMode,
      foundationState: simulationCharacterGenerationAnchors.foundationState,
      publicRoleKey: simulationCharacterGenerationAnchors.commandConstraints,
      firstFacetKey: simulationCharacterGenerationAnchors.firstFacetKey,
      batchId: simulationCharacterGenerationAnchors.batchId,
      batchIndex: simulationCharacterGenerationAnchors.batchIndex,
    }).from(simulationCharacters)
      .innerJoin(
        simulationCharacterGenerationAnchors,
        eq(simulationCharacterGenerationAnchors.characterId, simulationCharacters.id),
      )
      .where(eq(simulationCharacters.lifeId, lifeId))
      .orderBy(asc(simulationCharacters.createdAt), asc(simulationCharacters.id))
      .offset(offset)
      .limit(limit);
    const referencedRows = rows.length === 0 ? [] : await this.database.select({
      characterId: simulationWorldEventCharacters.characterId,
    }).from(simulationWorldEventCharacters).where(inArray(
      simulationWorldEventCharacters.characterId,
      rows.map((row) => row.id),
    ));
    const referencedCharacterIds = new Set(referencedRows.map((row) => row.characterId));
    return {
      total,
      offset,
      limit,
      characters: rows.map((row) => ({
        id: row.id,
        name: row.name,
        foundationState: row.foundationState,
        publicRoleKey: row.publicRoleKey.publicRoleKey,
        firstFacetKey: row.firstFacetKey,
        batchId: row.batchId,
        batchIndex: row.batchIndex,
        canDelete: row.creationMode === "random_generated" && !referencedCharacterIds.has(row.id),
      })),
    };
  }

  public async delete(lifeId: string, characterId: string) {
    const result = await this.deleteMany(lifeId, [characterId]);
    return { characterId: result.characterIds[0], deleted: true as const };
  }

  public async deleteMany(lifeId: string, characterIds: string[]) {
    const uniqueCharacterIds = [...new Set(characterIds)];
    if (uniqueCharacterIds.length === 0) {
      throw new SimulationRuntimeError("conflict", "请至少选择一名要删除的人物");
    }
    const targets = await this.database.select({
      characterId: simulationCharacters.id,
      characterName: simulationCharacters.name,
      creationMode: simulationCharacters.creationMode,
      protagonistCharacterId: lifeInstances.protagonistCharacterId,
      subjectEntityId: worldEntityCharacterBindings.entityId,
    }).from(simulationCharacters)
      .innerJoin(lifeInstances, eq(lifeInstances.id, simulationCharacters.lifeId))
      .leftJoin(
        worldEntityCharacterBindings,
        eq(worldEntityCharacterBindings.characterId, simulationCharacters.id),
      )
      .where(and(
        eq(simulationCharacters.lifeId, lifeId),
        inArray(simulationCharacters.id, uniqueCharacterIds),
      ));
    if (targets.length !== uniqueCharacterIds.length) {
      throw new SimulationRuntimeError("not_found", "所选人物中有角色不存在或不属于当前人生，未删除任何人物");
    }
    const protectedTarget = targets.find((target) =>
      target.protagonistCharacterId === target.characterId || target.creationMode !== "random_generated");
    if (protectedTarget) {
      throw new SimulationRuntimeError("conflict", `${protectedTarget.characterName} 不是可删除的随机非玩家人物，未删除任何人物`);
    }
    const [referencedTarget] = await this.database.select({
      characterId: simulationWorldEventCharacters.characterId,
    }).from(simulationWorldEventCharacters).where(inArray(
      simulationWorldEventCharacters.characterId,
      uniqueCharacterIds,
    )).limit(1);
    if (referencedTarget) {
      const characterName = targets.find((target) => target.characterId === referencedTarget.characterId)?.characterName;
      throw new SimulationRuntimeError(
        "conflict",
        `${characterName ?? "所选人物"}已经进入共享世界经历，不能直接删除；请保留历史人物身份`,
      );
    }
    const subjectEntityIds = targets
      .map((target) => target.subjectEntityId)
      .filter((entityId): entityId is string => Boolean(entityId));
    if (subjectEntityIds.length > 0) {
      const [child] = await this.database.select({
        id: worldEntityLocations.entityId,
        parentEntityId: worldEntityLocations.parentEntityId,
      })
        .from(worldEntityLocations)
        .where(inArray(worldEntityLocations.parentEntityId, subjectEntityIds))
        .limit(1);
      if (child) {
        const carrier = targets.find((target) => target.subjectEntityId === child.parentEntityId);
        throw new SimulationRuntimeError(
          "conflict",
          `${carrier?.characterName ?? "所选人物"}仍携带或穿戴物品，请先把物品移开；本次未删除任何人物`,
        );
      }
    }

    const active = (await this.runtime.getActiveSnapshot(lifeId)).actions
      .filter((action) => uniqueCharacterIds.includes(action.actorId) && ["planned", "running"].includes(action.status));
    for (const action of active) await this.runtime.stopAction(lifeId, action.id);
    await this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      if (subjectEntityIds.length > 0) {
        await session.delete(worldEntities).where(inArray(worldEntities.id, subjectEntityIds));
      }
      await session.delete(simulationCharacters).where(and(
        eq(simulationCharacters.lifeId, lifeId),
        inArray(simulationCharacters.id, uniqueCharacterIds),
      ));
    });
    for (const characterId of uniqueCharacterIds) {
      await this.runtime.unregisterDeletedCharacter(lifeId, characterId);
    }
    return { characterIds: uniqueCharacterIds, deleted: true as const };
  }
}
