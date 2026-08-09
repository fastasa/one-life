import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";

import { eq, inArray } from "drizzle-orm";

import { DeveloperLifeService } from "../../server/application/development/developerLifeService";
import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import {
  lifeInstances,
  simulationCharacters,
  worldEntities,
  worldEntityLocations,
} from "../../server/infrastructure/db/schema";
import { CharacterRepository } from "../../server/modules/simulation/characters/repositories/characterRepository";
import { CharacterStateRepository } from "../../server/modules/simulation/characters/repositories/characterStateRepository";
import { WorldEntityRepository } from "../../server/modules/simulation/entities/repositories/worldEntityRepository";
import { OdorSourceRepository } from "../../server/modules/simulation/perception/repositories/odorSourceRepository";
import { SimulationRuntimeCoordinator } from "../../server/modules/simulation/runtime/simulationRuntimeCoordinator";
import { LocalEmbeddedPostgres } from "../database/embeddedPostgres";
import {
  inspectCharacterRecreation,
  recreateCharactersInLife,
  type CharacterRecreationSpec,
} from "../database/characterRecreation";

const reservePort = () => new Promise<number>((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      reject(new Error("无法为角色重建隔离验收分配端口"));
      return;
    }
    server.close((error) => error ? reject(error) : resolvePort(address.port));
  });
});

const runId = `${process.pid}-${randomUUID()}`;
const databaseDirectory = resolve(`var/postgres/character-recreation-${runId}`);
const port = await reservePort();
const configuration = {
  databaseDirectory,
  port,
  user: "one_life_character_recreation",
  password: randomBytes(32).toString("base64url"),
  database: "one_life_character_recreation",
  persistent: true,
  verbose: process.env.ONE_LIFE_TEST_POSTGRES_VERBOSE === "true",
};
const postgres = new LocalEmbeddedPostgres(configuration);
const reportPath = resolve("var/verification/character-generation/character-recreation-roundtrip.json");
let database = createDatabaseRuntime(postgres.connectionString);
let verificationStage = "start_postgres";

try {
  await postgres.start();
  verificationStage = "migrate_schema";
  await migrateDatabase(database.db);
  const runtime = new SimulationRuntimeCoordinator(database.db);
  const lifeService = new DeveloperLifeService(database.db, runtime, {
    userId: "00000000-0000-4000-8000-000000000099",
    displayName: "角色重建隔离验收",
  });
  verificationStage = "bootstrap_fixture";
  const created = await lifeService.bootstrap({
    lifeName: "角色整实例重建隔离验收",
    characters: [
      {
        creationMode: "random_generated",
        controlMode: "player_direct",
        generationSeed: "recreation-fixture-old-player",
        name: "用户",
        sexAtBirth: "female",
        startingAgeYears: 28,
        anchorDomainKeys: [],
        forcedComponentKeys: [],
      },
      {
        creationMode: "random_generated",
        controlMode: "autonomous",
        generationSeed: "recreation-fixture-old-autonomous",
        name: "星依",
        sexAtBirth: "female",
        startingAgeYears: 18,
        anchorDomainKeys: [],
        forcedComponentKeys: [],
      },
    ],
  });
  const oldCharacterIds = created.characters.map((entry) => entry.identity.id);
  const entityRepository = new WorldEntityRepository(database.db);
  const oldSubjectIds = await Promise.all(oldCharacterIds.map((id) => entityRepository.findCharacterSubjectEntityId(id)));
  if (oldSubjectIds.some((id) => !id)) throw new Error("隔离旧角色缺少世界实体主体");
  const ringId = await entityRepository.findEntityIdByInstanceKey(created.life.id, "small_ring");
  const jacketId = await entityRepository.findEntityIdByInstanceKey(created.life.id, "worn_jacket");
  if (!ringId || !jacketId) throw new Error("隔离人生缺少戒指或外套");
  const worldEntityCountBefore = (await database.db.select({ id: worldEntities.id }).from(worldEntities)
    .where(eq(worldEntities.lifeId, created.life.id))).length;

  const specs: CharacterRecreationSpec[] = [
    {
      expectedCharacterId: oldCharacterIds[0]!,
      controlMode: "player_direct",
      name: "用户",
      sexAtBirth: "female",
      startingAgeYears: 28,
      generationSeed: "recreation-fixture-new-player",
    },
    {
      expectedCharacterId: oldCharacterIds[1]!,
      controlMode: "autonomous",
      name: "星依",
      sexAtBirth: "female",
      startingAgeYears: 18,
      generationSeed: "recreation-fixture-new-autonomous",
    },
  ];
  verificationStage = "inspect_recreation";
  const inspection = await inspectCharacterRecreation(database.db, created.life.id, specs);
  if (inspection.activeActionIds.length !== 0 || inspection.characters.length !== 2) {
    throw new Error("隔离预检没有得到可替换的两角色状态");
  }
  let driftRejected = false;
  try {
    await inspectCharacterRecreation(database.db, created.life.id, [
      { ...specs[0]!, expectedCharacterId: randomUUID() },
      specs[1]!,
    ]);
  } catch {
    driftRejected = true;
  }
  if (!driftRejected) throw new Error("错误旧角色 ID 没有被预检拒绝");

  verificationStage = "apply_recreation";
  const receipt = await recreateCharactersInLife(database.db, created.life.id, specs);
  verificationStage = "verify_transaction_result";
  const characters = await new CharacterRepository(database.db).findAllInLife(created.life.id);
  if (characters.length !== 2 || characters.some((entry) => oldCharacterIds.includes(entry.id))) {
    throw new Error("重建后角色集合仍含旧角色或数量不等于二");
  }
  if (characters.some((entry) => entry.creationMode !== "random_generated" || entry.sexAtBirth !== "female")) {
    throw new Error("重建后的创建方式或出生性别不正确");
  }
  const states = await new CharacterStateRepository(database.db).findByCharacterIds(characters.map((entry) => entry.id));
  for (const character of characters) {
    const state = states.get(character.id);
    const body = state?.bodyParts.find((entry) => entry.definitionKey === "body");
    if (!state || state.profile.appearance?.version !== 2
      || state.bodyParts.length !== 81 || state.skills.length !== 6 || state.decisionTendencies.length !== 6
      || state.facets.length !== 1
      || !body || [body.lengthMm, body.widthMm, body.thicknessMm, body.weightGrams].some((value) => value === null)) {
      throw new Error(`新角色 ${character.name} 没有完整随机基础面、身体测量或基础数值`);
    }
  }
  const aggregates = await new WorldEntityRepository(database.db).findByLifeId(created.life.id);
  const worldEntityCountAfter = aggregates.length;
  if (worldEntityCountAfter !== worldEntityCountBefore) throw new Error("角色重建改变了世界实体总数");
  if (!aggregates.some((entry) => entry.entity.id === ringId) || !aggregates.some((entry) => entry.entity.id === jacketId)) {
    throw new Error("角色重建丢失了原有戒指或外套实体");
  }
  const oldSubjectRows = await database.db.select({ id: worldEntities.id }).from(worldEntities)
    .where(inArray(worldEntities.id, oldSubjectIds as string[]));
  if (oldSubjectRows.length !== 0) throw new Error("旧角色世界实体主体没有删除");
  const oldCharacterRows = await database.db.select({ id: simulationCharacters.id }).from(simulationCharacters)
    .where(inArray(simulationCharacters.id, oldCharacterIds));
  if (oldCharacterRows.length !== 0) throw new Error("旧角色身份行没有删除");
  const oldParentRows = await database.db.select({ entityId: worldEntityLocations.entityId }).from(worldEntityLocations)
    .where(inArray(worldEntityLocations.parentEntityId, oldSubjectIds as string[]));
  if (oldParentRows.length !== 0) throw new Error("仍有物件挂在旧角色主体下");
  const [life] = await database.db.select({ protagonistCharacterId: lifeInstances.protagonistCharacterId })
    .from(lifeInstances).where(eq(lifeInstances.id, created.life.id)).limit(1);
  const newPlayer = receipt.newCharacters.find((entry) => entry.controlMode === "player_direct");
  if (!newPlayer || life?.protagonistCharacterId !== newPlayer.id) throw new Error("人生主角没有切换到新玩家角色");
  const odorSources = await new OdorSourceRepository(database.db).findByLifeRoom(created.life.id, created.room.id);
  if (odorSources.filter((entry) => receipt.newCharacters.some((character) => character.subjectEntityId === entry.sourceEntityId)).length < 2) {
    throw new Error("两名新角色没有各自生成身体气味来源");
  }

  verificationStage = "stop_before_restart";
  await database.close();
  await postgres.stop();
  verificationStage = "restart_postgres";
  const restartedPostgres = new LocalEmbeddedPostgres(configuration);
  await restartedPostgres.start();
  database = createDatabaseRuntime(restartedPostgres.connectionString);
  const restartedCharacters = await new CharacterRepository(database.db).findAllInLife(created.life.id);
  if (JSON.stringify(restartedCharacters.map((entry) => entry.id).sort())
    !== JSON.stringify(receipt.newCharacters.map((entry) => entry.id).sort())) {
    throw new Error("隔离数据库重启后没有读回同一组新角色 UUID");
  }
  await database.close();
  await restartedPostgres.stop();

  verificationStage = "write_report";
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify({
    characterRecreationRoundtrip: true,
    driftRejected,
    oldCharacterIds,
    oldSubjectIds,
    preservedItemIds: [ringId, jacketId],
    worldEntityCountBefore,
    worldEntityCountAfter,
    receipt,
    restartReadBackCharacterIds: restartedCharacters.map((entry) => entry.id),
  }, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    characterRecreationRoundtrip: true,
    reportPath,
    oldCharacterIds,
    newCharacterIds: receipt.newCharacters.map((entry) => entry.id),
    preservedItemIds: [ringId, jacketId],
  }));
} catch (error) {
  const detail = error instanceof Error ? error.stack ?? error.message : JSON.stringify(error);
  throw new Error(`角色重建隔离验收失败于 ${verificationStage}：${detail}`);
} finally {
  await database.close().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
}
