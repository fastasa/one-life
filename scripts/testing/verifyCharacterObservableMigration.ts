import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";

import { z } from "zod";

import { DeveloperLifeService } from "../../server/application/development/developerLifeService";
import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { migrateDatabase } from "../../server/infrastructure/db/migrate";
import { SimulationRuntimeCoordinator } from "../../server/modules/simulation/runtime/simulationRuntimeCoordinator";
import { CharacterObservableAppearanceV2Schema } from "../../shared/contracts/observable";
import { createCharacterDraft } from "../../src/features/developer/characterDraft";
import { LocalEmbeddedPostgres } from "../database/embeddedPostgres";

const reservePort = () => new Promise<number>((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      reject(new Error("无法为角色迁移验收分配隔离数据库端口"));
      return;
    }
    server.close((error) => error ? reject(error) : resolvePort(address.port));
  });
});

type CommandResult = { exitCode: number; stdout: string; stderr: string };

const runMigration = (
  databaseUrl: string,
  mode: "dry-run" | "apply" | "restore",
  lifeId: string,
  extraArguments: string[] = [],
) => new Promise<CommandResult>((resolveResult, reject) => {
  const child = spawn(process.execPath, [
    resolve("node_modules/tsx/dist/cli.mjs"),
    resolve("scripts/database/migrateCurrentCharacterObservables.ts"),
    mode,
    `--life-id=${lifeId}`,
    ...extraArguments,
  ], {
    cwd: resolve("."),
    windowsHide: true,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
  const timeout = setTimeout(() => {
    child.kill();
    reject(new Error(`角色迁移 ${mode} 验收超过 120 秒`));
  }, 120_000);
  child.once("error", (error) => {
    clearTimeout(timeout);
    reject(error);
  });
  child.once("exit", (exitCode) => {
    clearTimeout(timeout);
    resolveResult({ exitCode: exitCode ?? -1, stdout, stderr });
  });
});

const lastJsonLine = (output: string) => {
  const line = output.trim().split(/\r?\n/).reverse().find((entry) => entry.trim().startsWith("{"));
  if (!line) throw new Error(`迁移命令没有输出 JSON 回执：${output}`);
  return JSON.parse(line) as Record<string, unknown>;
};

const expectExit = (result: CommandResult, expected: number, label: string) => {
  if (result.exitCode !== expected) {
    throw new Error(`${label} 退出码应为 ${expected}，实际为 ${result.exitCode}\n${result.stdout}\n${result.stderr}`);
  }
};

const hashFile = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const runId = `${Date.now()}-${process.pid}`;
const databasePort = await reservePort();
const postgres = new LocalEmbeddedPostgres({
  databaseDirectory: resolve(`var/postgres/character-migration-${runId}`),
  port: databasePort,
  user: "one_life_character_migration",
  password: randomBytes(32).toString("base64url"),
  database: "one_life_character_migration",
  persistent: false,
  verbose: process.env.ONE_LIFE_TEST_POSTGRES_VERBOSE === "true",
});
const reportPath = resolve("var/verification/character-generation/character-observable-migration-roundtrip.json");

let setupDatabase: ReturnType<typeof createDatabaseRuntime> | null = null;
let setupRuntime: SimulationRuntimeCoordinator | null = null;
let verificationStage = "start_postgres";
let verificationFailed = false;
let verificationFailure: unknown;
try {
  await postgres.start();
  verificationStage = "migrate_schema";
  setupDatabase = createDatabaseRuntime(postgres.connectionString);
  await migrateDatabase(setupDatabase.db);
  verificationStage = "create_fixture_life";
  setupRuntime = new SimulationRuntimeCoordinator(setupDatabase.db);
  const lifeService = new DeveloperLifeService(setupDatabase.db, setupRuntime, {
    userId: randomUUID(),
    displayName: "角色迁移隔离验收",
  });
  const catalogs = lifeService.getCharacterCatalogs();
  const player = createCharacterDraft(catalogs, "player_direct");
  const autonomous = createCharacterDraft(catalogs, "autonomous");
  player.name = "迁移用户样本";
  player.startingAgeYears = 0;
  autonomous.name = "迁移同伴样本";
  autonomous.startingAgeYears = 0;
  const created = await lifeService.bootstrap({ lifeName: "角色可观察资料迁移隔离验收", characters: [player, autonomous] });
  const characters = created.characters.map((entry) => ({
    id: entry.identity.id,
    controlMode: entry.control.controlMode,
    originalBirthAt: entry.identity.birthAt,
    originalSexAtBirth: entry.identity.sexAtBirth,
    targetSexAtBirth: entry.control.controlMode === "autonomous" ? "female" as const : entry.identity.sexAtBirth,
    targetAge: entry.control.controlMode === "player_direct" ? 26 : 34,
  }));
  await setupDatabase.pool.query(
    "update simulation_character_profiles set appearance = null where character_id = any($1::uuid[])",
    [characters.map((entry) => entry.id)],
  );
  await setupRuntime.stop();
  setupRuntime = null;
  await setupDatabase.close();
  setupDatabase = null;

  verificationStage = "dry_run";
  const dryRun = await runMigration(postgres.connectionString, "dry-run", created.life.id);
  expectExit(dryRun, 2, "无年龄覆盖的只读预检");
  const dryRunReceipt = lastJsonLine(dryRun.stdout);
  if (dryRunReceipt.status !== "blocked" || dryRunReceipt.writesPerformed !== false) {
    throw new Error("只读预检没有以 blocked / writesPerformed=false 停止");
  }

  const ageArguments = characters.map((entry) => `--starting-age=${entry.id}:${entry.targetAge}`);
  const sexArguments = characters
    .filter((entry) => entry.targetSexAtBirth !== entry.originalSexAtBirth)
    .map((entry) => `--sex-at-birth=${entry.id}:${entry.targetSexAtBirth}`);
  const migrationArguments = [...ageArguments, ...sexArguments];
  verificationStage = "apply";
  const apply = await runMigration(postgres.connectionString, "apply", created.life.id, migrationArguments);
  expectExit(apply, 0, "迁移应用");
  const applyReceipt = lastJsonLine(apply.stdout);
  const backupPath = z.string().parse(applyReceipt.backupPath);
  const receiptPath = z.string().parse(applyReceipt.receiptPath);
  if (!existsSync(backupPath) || !existsSync(`${backupPath}.sha256`) || !existsSync(receiptPath)) {
    throw new Error("迁移应用没有生成备份、哈希或回执");
  }
  const expectedHash = readFileSync(`${backupPath}.sha256`, "utf8").trim();
  if (hashFile(backupPath) !== expectedHash) throw new Error("迁移备份 SHA-256 读回不一致");

  verificationStage = "restart_read_back";
  let verificationDatabase = createDatabaseRuntime(postgres.connectionString);
  const appliedRows = await verificationDatabase.pool.query<{
    id: string;
    creation_mode: string;
    birth_at: string | Date;
    sex_at_birth: "female" | "male";
    appearance: unknown;
    facet_count: number;
    odor_count: number;
    male_specific_part_count: number;
    female_specific_part_count: number;
  }>(`
    select c.id, c.creation_mode, c.birth_at, c.sex_at_birth, p.appearance,
      (select count(*)::int from simulation_character_facets f where f.character_id = c.id and f.facet_key = 'appearance.base') as facet_count,
      (select count(*)::int from simulation_odor_sources o
        join world_entity_character_bindings b on b.entity_id = o.source_entity_id
        where b.character_id = c.id) as odor_count,
      (select count(*)::int from simulation_character_body_parts bp where bp.character_id = c.id
        and bp.definition_key = any(array['male_reproductive_system','penis','prostate','left_testicle','right_testicle'])) as male_specific_part_count,
      (select count(*)::int from simulation_character_body_parts bp where bp.character_id = c.id
        and bp.definition_key = any(array['female_reproductive_system','vulva','vagina','uterus','left_ovary','right_ovary'])) as female_specific_part_count
    from simulation_characters c
    join simulation_character_profiles p on p.character_id = c.id
    where c.id = any($1::uuid[])
    order by c.id
  `, [characters.map((entry) => entry.id)]);
  if (appliedRows.rows.length !== 2) throw new Error("迁移应用后没有读回两名角色");
  for (const row of appliedRows.rows) {
    const source = characters.find((entry) => entry.id === row.id)!;
    CharacterObservableAppearanceV2Schema.parse(row.appearance);
    if (row.creation_mode !== "developer_defined" || row.facet_count !== 1 || row.odor_count < 1) {
      throw new Error(`迁移应用后的角色状态不完整：${row.id}`);
    }
    const expectedMaleParts = source.targetSexAtBirth === "male" ? 5 : 0;
    const expectedFemaleParts = source.targetSexAtBirth === "female" ? 6 : 0;
    if (
      row.sex_at_birth !== source.targetSexAtBirth
      || row.male_specific_part_count !== expectedMaleParts
      || row.female_specific_part_count !== expectedFemaleParts
    ) {
      throw new Error(`迁移应用后的性别或身体方案不一致：${row.id}`);
    }
  }
  await verificationDatabase.close();

  verificationStage = "restore";
  const restore = await runMigration(postgres.connectionString, "restore", created.life.id, [`--backup=${backupPath}`]);
  expectExit(restore, 0, "迁移恢复");
  const restoreReceipt = lastJsonLine(restore.stdout);
  if (restoreReceipt.status !== "restored") throw new Error("迁移恢复没有返回 restored");

  verificationDatabase = createDatabaseRuntime(postgres.connectionString);
  const restoredRows = await verificationDatabase.pool.query<{
    id: string;
    birth_at: string | Date;
    sex_at_birth: "female" | "male";
    appearance: unknown;
    facet_count: number;
    odor_count: number;
    male_specific_part_count: number;
    female_specific_part_count: number;
  }>(`
    select c.id, c.birth_at, c.sex_at_birth, p.appearance,
      (select count(*)::int from simulation_character_facets f where f.character_id = c.id and f.facet_key = 'appearance.base') as facet_count,
      (select count(*)::int from simulation_odor_sources o
        join world_entity_character_bindings b on b.entity_id = o.source_entity_id
        where b.character_id = c.id) as odor_count,
      (select count(*)::int from simulation_character_body_parts bp where bp.character_id = c.id
        and bp.definition_key = any(array['male_reproductive_system','penis','prostate','left_testicle','right_testicle'])) as male_specific_part_count,
      (select count(*)::int from simulation_character_body_parts bp where bp.character_id = c.id
        and bp.definition_key = any(array['female_reproductive_system','vulva','vagina','uterus','left_ovary','right_ovary'])) as female_specific_part_count
    from simulation_characters c
    join simulation_character_profiles p on p.character_id = c.id
    where c.id = any($1::uuid[])
    order by c.id
  `, [characters.map((entry) => entry.id)]);
  for (const row of restoredRows.rows) {
    const source = characters.find((entry) => entry.id === row.id)!;
    if (row.appearance !== null || row.facet_count !== 0 || row.odor_count !== 0) {
      throw new Error(`恢复后仍残留迁移资料：${row.id}`);
    }
    if (new Date(row.birth_at).toISOString() !== new Date(source.originalBirthAt).toISOString()) {
      throw new Error(`恢复后出生时间没有回到原值：${row.id}`);
    }
    const expectedMaleParts = source.originalSexAtBirth === "male" ? 5 : 0;
    const expectedFemaleParts = source.originalSexAtBirth === "female" ? 6 : 0;
    if (
      row.sex_at_birth !== source.originalSexAtBirth
      || row.male_specific_part_count !== expectedMaleParts
      || row.female_specific_part_count !== expectedFemaleParts
    ) {
      throw new Error(`恢复后的性别或身体方案没有回到原值：${row.id}`);
    }
  }
  await verificationDatabase.close();

  verificationStage = "second_apply";
  const secondApply = await runMigration(postgres.connectionString, "apply", created.life.id, migrationArguments);
  expectExit(secondApply, 0, "第二次迁移应用");
  const secondApplyReceipt = lastJsonLine(secondApply.stdout);
  const secondBackupPath = z.string().parse(secondApplyReceipt.backupPath);
  verificationDatabase = createDatabaseRuntime(postgres.connectionString);
  await verificationDatabase.pool.query(
    "update simulation_characters set birth_at = birth_at - interval '1 day' where id = $1",
    [characters[0]!.id],
  );
  await verificationDatabase.close();
  verificationStage = "refuse_restore_after_drift";
  const refusedRestore = await runMigration(
    postgres.connectionString,
    "restore",
    created.life.id,
    [`--backup=${secondBackupPath}`],
  );
  if (refusedRestore.exitCode === 0 || !`${refusedRestore.stdout}\n${refusedRestore.stderr}`.includes("在迁移后又被修改")) {
    throw new Error(`迁移后发生漂移时恢复没有明确拒绝\n${refusedRestore.stdout}\n${refusedRestore.stderr}`);
  }

  const report = {
    schemaVersion: 1,
    verifiedAt: new Date().toISOString(),
    isolatedLifeId: created.life.id,
    characterCount: characters.length,
    dryRunBlockedWithoutAges: true,
    dryRunWritesPerformed: false,
    backupReadBackSha256Verified: true,
    applyPersistedV2Appearance: true,
    applyPreservedCreationMode: true,
    restartReadBackVerified: true,
    restoreReturnedOriginalAppearanceAndBirthAt: true,
    applyCorrectedSexAndBodyPlan: true,
    restoreReturnedOriginalSexAndBodyPlan: true,
    restoreRemovedInsertedFacetsAndOdors: true,
    restoreRefusedAfterDrift: true,
    backupPath,
    receiptPath,
    secondBackupPath,
  };
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ ...report, reportPath }));
} catch (error) {
  verificationFailed = true;
  verificationFailure = error;
} finally {
  await setupRuntime?.stop().catch(() => undefined);
  await setupDatabase?.close().catch(() => undefined);
  await postgres.stop().catch(() => undefined);
}

if (verificationFailed) {
  const message = verificationFailure instanceof Error
    ? `${verificationFailure.name}: ${verificationFailure.message}\n${verificationFailure.stack ?? ""}`
    : String(verificationFailure);
  throw new Error(`角色迁移隔离验收失败，阶段=${verificationStage}\n${message}`);
}
