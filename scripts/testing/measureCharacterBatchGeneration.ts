import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { resolve } from "node:path";

import { CharacterBatchGenerationService } from "../../server/application/simulation/characterBatchGenerationService";
import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import { DeveloperIdentityRepository } from "../../server/modules/identity-access/repositories/developerIdentityRepository";
import { LifeRepository } from "../../server/modules/life/repositories/lifeRepository";
import { WorldClockRepository } from "../../server/modules/simulation/time/repositories/worldClockRepository";
import { LocalEmbeddedPostgres } from "../database/embeddedPostgres";

const reservePort = () => new Promise<number>((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      reject(new Error("无法为人物批量基准分配数据库端口"));
      return;
    }
    server.close((error) => error ? reject(error) : resolvePort(address.port));
  });
});

const port = await reservePort();
const instanceId = `${process.pid}-${randomUUID()}`;
const postgres = new LocalEmbeddedPostgres({
  databaseDirectory: resolve(`var/postgres/benchmark-character-batch-${instanceId}`),
  port,
  user: "one_life_benchmark",
  password: randomBytes(32).toString("base64url"),
  database: "one_life_benchmark",
  persistent: false,
});

await postgres.start();
const database = createDatabaseRuntime(postgres.connectionString);
try {
  await migrateDatabase(database.db);
  const ownerId = randomUUID();
  const lifeId = randomUUID();
  await new DeveloperIdentityRepository(database.db).upsert({
    id: ownerId,
    displayName: "人物批量性能基准",
  });
  await new LifeRepository(database.db).create({ id: lifeId, ownerUserId: ownerId, name: "人物批量性能基准" });
  await new WorldClockRepository(database.db).create(lifeId, "2026-08-08T08:00:00.000Z");
  const service = new CharacterBatchGenerationService(database.db);

  const measurements = [];
  for (const count of [100, 1000] as const) {
    const specification = {
      idempotencyKey: `benchmark-craftspeople-${count}`,
      batchSeed: `benchmark-craftspeople-seed-${count}`,
      count,
      publicRoleKey: "craftsperson" as const,
      firstFacetKey: "experience.known_events" as const,
      anchorDomainKeys: [],
      ageRange: { minimumYears: 18, maximumYears: 70 },
      specialGroups: count === 1000 ? [{
        count: 1,
        covertRoleKey: "assassin" as const,
        publicRoleKey: "craftsperson" as const,
        anchorDomainKeys: ["activity.violence_exposure" as const],
      }] : [],
    };
    const startedAt = performance.now();
    const generated = await service.generate(lifeId, specification);
    const elapsedMilliseconds = performance.now() - startedAt;
    const replayStartedAt = performance.now();
    const replayed = await service.generate(lifeId, specification);
    const replayMilliseconds = performance.now() - replayStartedAt;
    if (!generated.created || replayed.created) throw new Error(`${count} 人批次幂等状态不正确`);
    if (generated.batch.characterIds.length !== count) throw new Error(`${count} 人批次返回数量不正确`);
    const rowCounts = await database.pool.query<{
      characters: string;
      facets: string;
      profiles: string;
      skills: string;
      senses: string;
    }>(`
      select
        count(distinct a.character_id)::text as characters,
        count(distinct f.character_id)::text as facets,
        count(distinct p.character_id)::text as profiles,
        count(distinct sk.character_id)::text as skills,
        count(distinct se.character_id)::text as senses
      from simulation_character_generation_anchors a
      left join simulation_character_facets f on f.character_id = a.character_id
      left join simulation_character_profiles p on p.character_id = a.character_id
      left join simulation_character_skills sk on sk.character_id = a.character_id
      left join simulation_character_senses se on se.character_id = a.character_id
      where a.batch_id = $1
    `, [generated.batch.id]);
    if (rowCounts.rows[0]?.characters !== String(count)
      || rowCounts.rows[0]?.facets !== String(count)
      || rowCounts.rows[0]?.profiles !== "0"
      || rowCounts.rows[0]?.skills !== "0"
      || rowCounts.rows[0]?.senses !== "0") {
      throw new Error(`${count} 人批次不符合最小底稿边界`);
    }
    measurements.push({
      count,
      elapsedMilliseconds: Number(elapsedMilliseconds.toFixed(2)),
      replayMilliseconds: Number(replayMilliseconds.toFixed(2)),
      charactersPerSecond: Number((count / (elapsedMilliseconds / 1000)).toFixed(2)),
      modelCalls: 0,
      storage: rowCounts.rows[0],
    });
  }

  const hundred = measurements.find((entry) => entry.count === 100)!;
  const thousand = measurements.find((entry) => entry.count === 1000)!;
  if (hundred.elapsedMilliseconds > 5_000) throw new Error(`100 人生成超过 5 秒预算：${hundred.elapsedMilliseconds}ms`);
  if (thousand.elapsedMilliseconds > 15_000) throw new Error(`1000 人生成超过 15 秒预算：${thousand.elapsedMilliseconds}ms`);
  console.log(JSON.stringify({
    generator: "deterministic-code-only",
    atomicBatch: true,
    measurements,
  }, null, 2));
} finally {
  await database.close();
  await postgres.stop();
}
