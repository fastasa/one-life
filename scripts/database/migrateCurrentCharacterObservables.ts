import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

import { z } from "zod";

import { loadServerConfig } from "../../server/config/environment";
import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { generateCharacterAppearance, CHARACTER_APPEARANCE_GENERATOR_VERSION } from "../../server/modules/simulation/characters/generation/appearanceGenerator";
import { generateFoundationOdorSources } from "../../server/modules/simulation/characters/generation/foundationOdorGenerator";
import { BODY_PART_DEFINITIONS } from "../../server/modules/simulation/health/bodyPartCatalog";
import { loadOrCreateLocalSecret } from "./localSecret";

const LifeIdSchema = z.uuid();
const workspaceRoot = resolve(process.cwd());
const mode = process.argv[2] ?? "dry-run";
const argumentValues = (prefix: string) => process.argv.slice(3).filter((value) => value.startsWith(prefix)).map((value) => value.slice(prefix.length));
const argumentValue = (prefix: string) => argumentValues(prefix)[0];
const lifeId = LifeIdSchema.parse(argumentValue("--life-id=") ?? "");
const outputRoot = resolve(workspaceRoot, "var/verification/character-generation");
const backupRoot = resolve(workspaceRoot, "var/backups/character-observable-migration");

const assertWorkspacePath = (path: string, requiredPrefix: string) => {
  const workspaceRelative = relative(workspaceRoot, path).replaceAll("\\", "/");
  if (workspaceRelative.startsWith("../") || !workspaceRelative.startsWith(requiredPrefix)) {
    throw new Error(`拒绝访问工作区指定目录之外的路径：${path}`);
  }
};
assertWorkspacePath(outputRoot, "var/verification/character-generation");
assertWorkspacePath(backupRoot, "var/backups/character-observable-migration");

const environmentFile = resolve(workspaceRoot, ".env");
if (existsSync(environmentFile)) process.loadEnvFile(environmentFile);
const runtimeStatePath = resolve(workspaceRoot, "var/player-runtime-control/runtime.json");
if (!process.env.DATABASE_URL && existsSync(runtimeStatePath)) {
  const runtimeState = JSON.parse(readFileSync(runtimeStatePath, "utf8")) as { databasePort?: number };
  const port = z.number().int().min(1).max(65_535).parse(runtimeState.databasePort);
  const password = loadOrCreateLocalSecret(
    process.env.ONE_LIFE_EMBEDDED_POSTGRES_PASSWORD_PATH ?? "var/secrets/development-postgres-password",
  );
  process.env.DATABASE_URL = `postgresql://one_life:${encodeURIComponent(password)}@127.0.0.1:${port}/one_life_dev`;
}
if (!process.env.DATABASE_URL) throw new Error("请先启动本地玩家运行时，或显式提供 DATABASE_URL");
const database = createDatabaseRuntime(loadServerConfig().databaseUrl);

type SexAtBirth = "female" | "male";

type CharacterCandidate = {
  id: string;
  name: string;
  sexAtBirth: SexAtBirth;
  birthAt: string | Date;
  creationMode: string;
  controlMode: "player_direct" | "autonomous";
  appearance: unknown;
  roomId: string;
  occupancyRadiusMeters: number;
  worldTime: string | Date;
  lifeCreatedAt: string | Date;
  bodyPartCount: number;
  minimumDevelopment: number | null;
  bodyLengthMm: number | null;
  bodyWeightGrams: number | null;
  subjectEntityId: string | null;
  bodyPartKeys: string[];
  conditionedBodyPartKeys: string[];
  measuredBodyPartKeys: string[];
};

type BodyPartBackupRow = {
  id: string;
  character_id: string;
  definition_key: string;
  parent_part_id: string | null;
  development: number;
  integrity: number;
  length_mm: number | null;
  width_mm: number | null;
  thickness_mm: number | null;
  weight_grams: number | null;
  present: boolean;
  generated_by_version: string;
  created_at: string;
  updated_at: string;
};

const bodyPlanKeyFor = (sexAtBirth: SexAtBirth) => `${sexAtBirth}_standard` as const;
const sexSpecificDefinitionsFor = (sexAtBirth: SexAtBirth) => BODY_PART_DEFINITIONS.filter((definition) =>
  definition.bodyPlanKeys.length === 1 && definition.bodyPlanKeys.includes(bodyPlanKeyFor(sexAtBirth)),
);
const sexSpecificKeySetFor = (sexAtBirth: SexAtBirth) => new Set<string>(
  sexSpecificDefinitionsFor(sexAtBirth).map((definition) => definition.key),
);

const parentFirst = <T extends { id: string; parent_part_id: string | null }>(rows: T[]) => {
  const remaining = new Map(rows.map((row) => [row.id, row]));
  const result: T[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining.values()].filter((row) => !row.parent_part_id || !remaining.has(row.parent_part_id));
    if (ready.length === 0) throw new Error("身体部位备份存在无法排序的父子循环");
    for (const row of ready) {
      result.push(row);
      remaining.delete(row.id);
    }
  }
  return result;
};

const iso = (value: string | Date) => new Date(value).toISOString();
const yearsBetween = (later: string | Date, earlier: string | Date) =>
  (new Date(later).getTime() - new Date(earlier).getTime()) / (365.2425 * 24 * 60 * 60 * 1_000);
const birthAtForAge = (worldTime: string | Date, ageYears: number) => {
  const date = new Date(worldTime);
  date.setUTCFullYear(date.getUTCFullYear() - ageYears);
  return date.toISOString();
};
const stableHash = (value: string) => createHash("sha256").update(value).digest("hex");
const canonicalJson = (value: unknown): string => {
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
};

const loadCandidates = async (): Promise<CharacterCandidate[]> => {
  const result = await database.pool.query<CharacterCandidate>(`
    select
      c.id,
      c.name,
      c.sex_at_birth as "sexAtBirth",
      c.birth_at as "birthAt",
      c.creation_mode as "creationMode",
      cc.control_mode as "controlMode",
      cp.appearance,
      ss.room_id as "roomId",
      ss.occupancy_radius_meters as "occupancyRadiusMeters",
      wc.world_time as "worldTime",
      li.created_at as "lifeCreatedAt",
      count(bp.id)::int as "bodyPartCount",
      min(bp.development) as "minimumDevelopment",
      max(bp.length_mm) filter (where bp.definition_key = 'body') as "bodyLengthMm",
      max(bp.weight_grams) filter (where bp.definition_key = 'body') as "bodyWeightGrams",
      max(web.entity_id::text) as "subjectEntityId",
      array(
        select body.definition_key
        from simulation_character_body_parts body
        where body.character_id = c.id
        order by body.definition_key
      ) as "bodyPartKeys",
      array(
        select distinct body.definition_key
        from simulation_character_body_parts body
        join simulation_character_body_conditions condition on condition.body_part_id = body.id
        where body.character_id = c.id
        order by body.definition_key
      ) as "conditionedBodyPartKeys",
      array(
        select body.definition_key
        from simulation_character_body_parts body
        where body.character_id = c.id
          and (body.length_mm is not null or body.width_mm is not null or body.thickness_mm is not null or body.weight_grams is not null)
        order by body.definition_key
      ) as "measuredBodyPartKeys"
    from simulation_characters c
    join life_instances li on li.id = c.life_id
    join simulation_world_clocks wc on wc.life_id = c.life_id
    join simulation_character_controls cc on cc.character_id = c.id
    join simulation_character_profiles cp on cp.character_id = c.id
    join simulation_character_spatial_states ss on ss.character_id = c.id
    left join simulation_character_body_parts bp on bp.character_id = c.id
    left join world_entity_character_bindings web on web.character_id = c.id
    where c.life_id = $1
    group by c.id, cc.control_mode, cp.appearance, ss.room_id, ss.occupancy_radius_meters, wc.world_time, li.created_at
    order by case cc.control_mode when 'player_direct' then 0 else 1 end, c.id
  `, [lifeId]);
  return result.rows;
};

const relatedEntities = async (subjectEntityIds: string[]) => {
  if (subjectEntityIds.length === 0) return [] as Array<Record<string, unknown>>;
  const result = await database.pool.query<{ row: Record<string, unknown> }>(`
    with recursive entity_tree as (
      select e.id, e.id as root_subject_entity_id from world_entities e where e.id = any($1::uuid[])
      union all
      select l.entity_id, parent.root_subject_entity_id
      from world_entity_locations l
      join entity_tree parent on parent.id = l.parent_entity_id
    )
    select to_jsonb(e) || jsonb_build_object(
      'location', to_jsonb(l),
      'characterId', b.character_id,
      'rootSubjectEntityId', tree.root_subject_entity_id
    ) as row
    from entity_tree tree
    join world_entities e on e.id = tree.id
    left join world_entity_locations l on l.entity_id = e.id
    left join world_entity_character_bindings b on b.entity_id = e.id
    order by e.instance_key
  `, [subjectEntityIds]);
  return result.rows.map((entry) => entry.row);
};

const blockersFor = (
  characters: CharacterCandidate[],
  ageOverrides: Map<string, number>,
  sexOverrides: Map<string, SexAtBirth>,
) => {
  const blockers: Array<{ characterId?: string; code: string; message: string }> = [];
  const characterIds = new Set(characters.map((entry) => entry.id));
  for (const characterId of [...ageOverrides.keys(), ...sexOverrides.keys()]) {
    if (!characterIds.has(characterId)) {
      blockers.push({ characterId, code: "OVERRIDE_CHARACTER_UNKNOWN", message: `覆盖参数引用了当前人生之外的角色 ${characterId}` });
    }
  }
  if (characters.length !== 2) blockers.push({ code: "CURRENT_LIFE_CHARACTER_COUNT", message: `当前人生应有 2 名角色，实际为 ${characters.length} 名` });
  if (characters.filter((entry) => entry.controlMode === "player_direct").length !== 1) {
    blockers.push({ code: "PROTAGONIST_COUNT", message: "当前人生必须恰有一名玩家直接控制角色" });
  }
  for (const character of characters) {
    const chronologicalAge = yearsBetween(character.worldTime, character.birthAt);
    if (character.appearance !== null) {
      blockers.push({ characterId: character.id, code: "APPEARANCE_ALREADY_EXISTS", message: `${character.name} 已有外貌，脚本拒绝覆盖` });
    }
    if (!character.subjectEntityId) {
      blockers.push({ characterId: character.id, code: "SUBJECT_ENTITY_MISSING", message: `${character.name} 缺少角色主体世界实体` });
    }
    if (character.bodyLengthMm !== null || character.bodyWeightGrams !== null) {
      blockers.push({ characterId: character.id, code: "BODY_MEASUREMENTS_ALREADY_EXIST", message: `${character.name} 已有正式身体总长或体重，必须先设计测量值保留策略` });
    }
    if (chronologicalAge < 0) {
      blockers.push({ characterId: character.id, code: "BIRTH_IN_FUTURE", message: `${character.name} 的出生时间晚于当前世界时间` });
    }
    if (chronologicalAge < 16 && (character.minimumDevelopment ?? 0) >= 90 && !ageOverrides.has(character.id)) {
      blockers.push({
        characterId: character.id,
        code: "AGE_BODY_CONTRADICTION",
        message: `${character.name} 的时间年龄约 ${chronologicalAge.toFixed(2)} 岁，但身体最低发育值为 ${character.minimumDevelopment}；需要显式提供成年起始年龄`,
      });
    }
    const targetSexAtBirth = sexOverrides.get(character.id) ?? character.sexAtBirth;
    if (targetSexAtBirth !== character.sexAtBirth) {
      const currentKeys = new Set(character.bodyPartKeys);
      const oldSpecificKeys = sexSpecificKeySetFor(character.sexAtBirth);
      const targetSpecificKeys = sexSpecificKeySetFor(targetSexAtBirth);
      const bodyPlanMatchesIdentity = [...oldSpecificKeys].every((key) => currentKeys.has(key))
        && [...targetSpecificKeys].every((key) => !currentKeys.has(key));
      if (!bodyPlanMatchesIdentity) {
        blockers.push({
          characterId: character.id,
          code: "BODY_PLAN_SEX_MISMATCH",
          message: `${character.name} 的现存身体方案与登记性别不一致，拒绝自动推断如何更正`,
        });
      }
      const statefulKeys = new Set([...character.conditionedBodyPartKeys, ...character.measuredBodyPartKeys]);
      const statefulOldSpecificKeys = [...oldSpecificKeys].filter((key) => statefulKeys.has(key));
      if (statefulOldSpecificKeys.length > 0) {
        blockers.push({
          characterId: character.id,
          code: "SEX_SPECIFIC_BODY_STATE_EXISTS",
          message: `${character.name} 的性别专属身体部位已有伤情或测量值（${statefulOldSpecificKeys.join("、")}），必须先制定保留策略`,
        });
      }
    }
  }
  return blockers;
};

const parseAgeOverrides = () => {
  const result = new Map<string, number>();
  for (const raw of argumentValues("--starting-age=")) {
    const match = /^(?<characterId>[0-9a-f-]{36}):(?<age>[0-9]{1,3})$/i.exec(raw);
    if (!match?.groups) throw new Error(`非法年龄覆盖参数：${raw}`);
    const characterId = z.uuid().parse(match.groups.characterId);
    const age = z.coerce.number().int().min(16).max(100).parse(match.groups.age);
    result.set(characterId, age);
  }
  return result;
};

const parseSexOverrides = () => {
  const result = new Map<string, SexAtBirth>();
  for (const raw of argumentValues("--sex-at-birth=")) {
    const match = /^(?<characterId>[0-9a-f-]{36}):(?<sexAtBirth>female|male)$/i.exec(raw);
    if (!match?.groups) throw new Error(`非法出生性别覆盖参数：${raw}`);
    const characterId = z.uuid().parse(match.groups.characterId);
    const sexAtBirth = z.enum(["female", "male"]).parse(match.groups.sexAtBirth!.toLowerCase());
    result.set(characterId, sexAtBirth);
  }
  return result;
};

const collectRows = async (tableName: string, columnName: string, ids: string[]) => {
  if (ids.length === 0) return [];
  const allowedTables = new Set([
    "simulation_characters", "simulation_character_profiles", "simulation_character_controls",
    "simulation_character_spatial_states", "simulation_character_senses", "simulation_character_skills",
    "simulation_character_decision_tendencies", "simulation_character_body_parts",
    "simulation_character_body_conditions", "simulation_character_facets", "simulation_odor_sources",
  ]);
  const allowedColumns = new Set(["id", "character_id", "source_entity_id", "body_part_id"]);
  if (!allowedTables.has(tableName) || !allowedColumns.has(columnName)) throw new Error("备份查询表或列不在白名单");
  const result = await database.pool.query<{ row: Record<string, unknown> }>(
    `select to_jsonb(t) as row from ${tableName} t where ${columnName} = any($1::uuid[]) order by 1::text`,
    [ids],
  );
  return result.rows.map((entry) => entry.row);
};

const createBackup = async (characters: CharacterCandidate[], entities: Array<Record<string, unknown>>) => {
  const characterIds = characters.map((entry) => entry.id);
  const entityIds = entities.map((entry) => String(entry.id));
  const bodyPartRows = await collectRows("simulation_character_body_parts", "character_id", characterIds);
  const bodyPartIds = bodyPartRows.map((entry) => String(entry.id));
  const backup = {
    backupVersion: 1,
    lifeId,
    createdAt: new Date().toISOString(),
    tables: {
      simulationCharacters: await collectRows("simulation_characters", "id", characterIds),
      profiles: await collectRows("simulation_character_profiles", "character_id", characterIds),
      controls: await collectRows("simulation_character_controls", "character_id", characterIds),
      spatialStates: await collectRows("simulation_character_spatial_states", "character_id", characterIds),
      senses: await collectRows("simulation_character_senses", "character_id", characterIds),
      skills: await collectRows("simulation_character_skills", "character_id", characterIds),
      tendencies: await collectRows("simulation_character_decision_tendencies", "character_id", characterIds),
      bodyParts: bodyPartRows,
      bodyConditions: await collectRows("simulation_character_body_conditions", "body_part_id", bodyPartIds),
      facets: await collectRows("simulation_character_facets", "character_id", characterIds),
      odorSources: await collectRows("simulation_odor_sources", "source_entity_id", entityIds),
      relatedEntities: entities,
    },
  };
  const serialized = `${JSON.stringify(backup, null, 2)}\n`;
  const path = resolve(backupRoot, `${lifeId}-${Date.now()}.json`);
  assertWorkspacePath(path, "var/backups/character-observable-migration");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serialized, "utf8");
  const readBack = readFileSync(path, "utf8");
  JSON.parse(readBack);
  const hash = stableHash(readBack);
  writeFileSync(`${path}.sha256`, `${hash}\n`, "utf8");
  if (stableHash(readFileSync(path, "utf8")) !== hash) throw new Error("迁移备份写后哈希验证失败");
  return { path, backup, hash };
};

const writeDryRun = (report: Record<string, unknown>) => {
  const path = resolve(outputRoot, `current-two-migration-dry-run-${lifeId}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return path;
};

try {
  const ageOverrides = parseAgeOverrides();
  const sexOverrides = parseSexOverrides();
  const characters = await loadCandidates();
  const entities = await relatedEntities(characters.flatMap((entry) => entry.subjectEntityId ? [entry.subjectEntityId] : []));
  const blockers = blockersFor(characters, ageOverrides, sexOverrides);
  const characterReport = characters.map((character) => ({
    id: character.id,
    name: character.name,
    controlMode: character.controlMode,
    sexAtBirth: character.sexAtBirth,
    requestedSexAtBirth: sexOverrides.get(character.id) ?? character.sexAtBirth,
    sexCorrectionRequired: (sexOverrides.get(character.id) ?? character.sexAtBirth) !== character.sexAtBirth,
    creationMode: character.creationMode,
    birthAt: iso(character.birthAt),
    worldTime: iso(character.worldTime),
    chronologicalAgeYears: Math.round(yearsBetween(character.worldTime, character.birthAt) * 100) / 100,
    bodyPartCount: Number(character.bodyPartCount),
    minimumBodyDevelopment: character.minimumDevelopment,
    appearanceState: character.appearance === null ? "empty" : "already_present",
    subjectEntityId: character.subjectEntityId,
    relatedEntityKeys: entities
      .filter((entry) => String(entry.rootSubjectEntityId ?? "") === String(character.subjectEntityId))
      .map((entry) => String(entry.instance_key)),
    requiredAgeOverride: blockers.some((entry) => entry.characterId === character.id && entry.code === "AGE_BODY_CONTRADICTION")
      ? `--starting-age=${character.id}:<16..100>`
      : null,
  }));

  if (mode === "dry-run") {
    const report = {
      mode,
      lifeId,
      status: blockers.length === 0 ? "ready" : "blocked",
      generatorVersion: CHARACTER_APPEARANCE_GENERATOR_VERSION,
      writesPerformed: false,
      characters: characterReport,
      blockers,
    };
    const reportPath = writeDryRun(report);
    console.log(JSON.stringify({ ...report, reportPath }));
    process.exitCode = blockers.length === 0 ? 0 : 2;
  } else if (mode === "apply") {
    if (blockers.length > 0) throw new Error(`迁移前检查失败：${JSON.stringify(blockers)}`);
    const { path: backupPath, backup, hash } = await createBackup(characters, entities);
    const receiptPath = `${backupPath}.receipt.json`;
    const client = await database.pool.connect();
    const receipt = {
      receiptVersion: 2,
      lifeId,
      backupPath,
      backupHash: hash,
      appliedAt: new Date().toISOString(),
      characters: [] as Array<{
        characterId: string;
        oldBirthAt: string;
        newBirthAt: string;
        oldSexAtBirth: SexAtBirth;
        newSexAtBirth: SexAtBirth;
        oldAppearance: unknown;
        newAppearance: unknown;
        insertedFacetKey: string;
        insertedOdorSourceIds: string[];
        removedBodyParts: BodyPartBackupRow[];
        insertedBodyParts: BodyPartBackupRow[];
      }>,
    };
    try {
      await client.query("begin");
      for (const character of characters) {
        const age = ageOverrides.get(character.id) ?? Math.floor(yearsBetween(character.worldTime, character.birthAt));
        if (age < 16 || age > 100) throw new Error(`${character.name} 的迁移年龄 ${age} 不合法`);
        const newBirthAt = ageOverrides.has(character.id) ? birthAtForAge(character.worldTime, age) : iso(character.birthAt);
        const newSexAtBirth = sexOverrides.get(character.id) ?? character.sexAtBirth;
        const seed = `migration:${lifeId}:${character.id}:appearance-v2`;
        const appearance = generateCharacterAppearance({
          seed,
          sexAtBirth: newSexAtBirth,
          ageYears: age,
          source: "migration",
        });
        if (appearance.visualBounds.lengthMeters / 2 > character.occupancyRadiusMeters) {
          throw new Error(`${character.name} 的外貌宽度超出现有占位半径`);
        }
        const profileUpdate = await client.query(
          "update simulation_character_profiles set appearance = $2::jsonb, updated_at = now() where character_id = $1 and appearance is null returning character_id",
          [character.id, JSON.stringify(appearance)],
        );
        if (profileUpdate.rowCount !== 1) throw new Error(`${character.name} 的外貌已变化，迁移停止`);
        const identityUpdate = await client.query(`
          update simulation_characters
          set birth_at = $2, sex_at_birth = $3, updated_at = now()
          where id = $1 and birth_at = $4 and sex_at_birth = $5
          returning id
        `, [character.id, newBirthAt, newSexAtBirth, iso(character.birthAt), character.sexAtBirth]);
        if (identityUpdate.rowCount !== 1) {
          throw new Error(`${character.name} 的年龄或性别已变化，迁移停止`);
        }

        const backedUpBodyParts = (backup.tables.bodyParts as BodyPartBackupRow[])
          .filter((entry) => entry.character_id === character.id);
        let removedBodyParts: BodyPartBackupRow[] = [];
        let insertedBodyParts: BodyPartBackupRow[] = [];
        if (newSexAtBirth !== character.sexAtBirth) {
          const oldSpecificKeys = sexSpecificKeySetFor(character.sexAtBirth);
          removedBodyParts = backedUpBodyParts.filter((entry) => oldSpecificKeys.has(entry.definition_key));
          for (const oldPart of parentFirst(removedBodyParts).reverse()) {
            await client.query("delete from simulation_character_body_parts where id = $1", [oldPart.id]);
          }

          const rootBody = backedUpBodyParts.find((entry) => entry.definition_key === "body");
          const oldSystemRoot = removedBodyParts.find((entry) => entry.parent_part_id === rootBody?.id);
          if (!rootBody || !oldSystemRoot) throw new Error(`${character.name} 缺少可用于性别身体方案更正的根部位`);
          const newDefinitions = sexSpecificDefinitionsFor(newSexAtBirth);
          const newIdByKey = new Map(newDefinitions.map((definition) => [definition.key, randomUUID()]));
          for (const definition of newDefinitions) {
            const parentPartId = definition.parentKey === "body"
              ? rootBody.id
              : newIdByKey.get(definition.parentKey ?? "") ?? null;
            await client.query(`
              insert into simulation_character_body_parts (
                id, character_id, definition_key, parent_part_id, development, integrity,
                length_mm, width_mm, thickness_mm, weight_grams, present, generated_by_version
              ) values ($1, $2, $3, $4, $5, $6, null, null, null, null, true, 'sex-correction-v1')
            `, [
              newIdByKey.get(definition.key), character.id, definition.key, parentPartId,
              oldSystemRoot.development, oldSystemRoot.integrity,
            ]);
          }
          const insertedRows = await client.query<{ row: BodyPartBackupRow }>(`
            select to_jsonb(bp) as row
            from simulation_character_body_parts bp
            where bp.id = any($1::uuid[])
            order by bp.id
          `, [[...newIdByKey.values()]]);
          insertedBodyParts = insertedRows.rows.map((entry) => entry.row);
        }
        await client.query(`
          insert into simulation_character_facets (
            character_id, facet_key, payload, generator_version, sub_seed,
            basis_component_keys, basis_domain_keys, materialized_by, materialized_at_world_time
          ) values ($1, 'appearance.base', $2::jsonb, $3, $4, '[]'::jsonb, '[]'::jsonb, 'migration', $5)
        `, [
          character.id,
          JSON.stringify({
            componentKeys: appearance.componentInstances.map((entry) => entry.componentKey),
            markerIds: appearance.markers.map((entry) => entry.markerId),
          }),
          CHARACTER_APPEARANCE_GENERATOR_VERSION,
          `${seed}|appearance.base`,
          iso(character.worldTime),
        ]);
        const characterEntities = entities.filter((entry) => String(entry.rootSubjectEntityId ?? "") === String(character.subjectEntityId));
        const jacket = characterEntities.find((entry) => String(entry.instance_key) === "worn_jacket");
        const odors = generateFoundationOdorSources(appearance, seed, { hasWornItem: Boolean(jacket) });
        const insertedOdorSourceIds: string[] = [];
        for (const odor of odors) {
          const id = randomUUID();
          insertedOdorSourceIds.push(id);
          const sourceEntityId = odor.sourceTarget === "worn_item" ? String(jacket?.id) : character.subjectEntityId!;
          await client.query(`
            insert into simulation_odor_sources (
              id, life_id, room_id, source_kind, source_entity_id, x_meters, y_meters,
              odor_key, initial_intensity, applied_at_world_time, decay_per_world_minute,
              transmission_factor, rules_version
            ) values ($1, $2, $3, 'entity', $4, null, null, $5, $6, $7, $8, 1, 1)
          `, [id, lifeId, character.roomId, sourceEntityId, odor.odorKey, odor.initialIntensity, iso(character.worldTime), odor.decayPerWorldMinute]);
        }
        const oldCharacter = (backup.tables.simulationCharacters as Array<Record<string, unknown>>).find((entry) => entry.id === character.id)!;
        const oldProfile = (backup.tables.profiles as Array<Record<string, unknown>>).find((entry) => entry.character_id === character.id)!;
        receipt.characters.push({
          characterId: character.id,
          oldBirthAt: iso(String(oldCharacter.birth_at)),
          newBirthAt,
          oldSexAtBirth: character.sexAtBirth,
          newSexAtBirth,
          oldAppearance: oldProfile.appearance,
          newAppearance: appearance,
          insertedFacetKey: "appearance.base",
          insertedOdorSourceIds,
          removedBodyParts,
          insertedBodyParts,
        });
      }
      await client.query("commit");
      writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
      console.log(JSON.stringify({ mode, status: "applied", lifeId, backupPath, receiptPath, characters: receipt.characters.map((entry) => entry.characterId) }));
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  } else if (mode === "restore") {
    const backupPath = resolve(argumentValue("--backup=") ?? "");
    assertWorkspacePath(backupPath, "var/backups/character-observable-migration");
    const receiptPath = `${backupPath}.receipt.json`;
    const expectedHash = readFileSync(`${backupPath}.sha256`, "utf8").trim();
    if (stableHash(readFileSync(backupPath, "utf8")) !== expectedHash) throw new Error("备份哈希不匹配，拒绝恢复");
    const receipt = JSON.parse(readFileSync(receiptPath, "utf8")) as {
      lifeId: string;
      characters: Array<{
        characterId: string;
        oldBirthAt: string;
        newBirthAt: string;
        oldSexAtBirth?: SexAtBirth;
        newSexAtBirth?: SexAtBirth;
        oldAppearance: unknown;
        newAppearance: unknown;
        insertedFacetKey: string;
        insertedOdorSourceIds: string[];
        removedBodyParts?: BodyPartBackupRow[];
        insertedBodyParts?: BodyPartBackupRow[];
      }>;
    };
    if (receipt.lifeId !== lifeId) throw new Error("恢复回执与目标人生不一致");
    const client = await database.pool.connect();
    try {
      await client.query("begin");
      for (const entry of receipt.characters) {
        const current = await client.query<{ appearance: unknown; birth_at: string | Date; sex_at_birth: SexAtBirth }>(
          "select p.appearance, c.birth_at, c.sex_at_birth from simulation_character_profiles p join simulation_characters c on c.id = p.character_id where p.character_id = $1 for update",
          [entry.characterId],
        );
        const expectedNewSexAtBirth = entry.newSexAtBirth ?? current.rows[0]!.sex_at_birth;
        if (
          canonicalJson(current.rows[0]?.appearance) !== canonicalJson(entry.newAppearance)
          || iso(current.rows[0]!.birth_at) !== iso(entry.newBirthAt)
          || current.rows[0]!.sex_at_birth !== expectedNewSexAtBirth
        ) {
          throw new Error(`角色 ${entry.characterId} 在迁移后又被修改，拒绝覆盖恢复`);
        }
        const insertedBodyParts = entry.insertedBodyParts ?? [];
        if (insertedBodyParts.length > 0) {
          const currentBodyParts = await client.query<{ row: BodyPartBackupRow }>(`
            select to_jsonb(bp) as row
            from simulation_character_body_parts bp
            where bp.id = any($1::uuid[])
            order by bp.id
          `, [insertedBodyParts.map((part) => part.id)]);
          if (canonicalJson(currentBodyParts.rows.map((item) => item.row)) !== canonicalJson(insertedBodyParts)) {
            throw new Error(`角色 ${entry.characterId} 的迁移身体方案在迁移后又被修改，拒绝覆盖恢复`);
          }
        }
        await client.query("delete from simulation_odor_sources where id = any($1::uuid[])", [entry.insertedOdorSourceIds]);
        await client.query("delete from simulation_character_facets where character_id = $1 and facet_key = $2", [entry.characterId, entry.insertedFacetKey]);
        for (const insertedPart of parentFirst(insertedBodyParts).reverse()) {
          await client.query("delete from simulation_character_body_parts where id = $1", [insertedPart.id]);
        }
        for (const oldPart of parentFirst(entry.removedBodyParts ?? [])) {
          await client.query(`
            insert into simulation_character_body_parts (
              id, character_id, definition_key, parent_part_id, development, integrity,
              length_mm, width_mm, thickness_mm, weight_grams, present, generated_by_version,
              created_at, updated_at
            ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
          `, [
            oldPart.id, oldPart.character_id, oldPart.definition_key, oldPart.parent_part_id,
            oldPart.development, oldPart.integrity, oldPart.length_mm, oldPart.width_mm,
            oldPart.thickness_mm, oldPart.weight_grams, oldPart.present, oldPart.generated_by_version,
            oldPart.created_at, oldPart.updated_at,
          ]);
        }
        if (entry.oldAppearance === null) {
          await client.query("update simulation_character_profiles set appearance = null, updated_at = now() where character_id = $1", [entry.characterId]);
        } else {
          await client.query("update simulation_character_profiles set appearance = $2::jsonb, updated_at = now() where character_id = $1", [entry.characterId, JSON.stringify(entry.oldAppearance)]);
        }
        await client.query(
          "update simulation_characters set birth_at = $2, sex_at_birth = $3, updated_at = now() where id = $1",
          [entry.characterId, entry.oldBirthAt, entry.oldSexAtBirth ?? current.rows[0]!.sex_at_birth],
        );
      }
      await client.query("commit");
      console.log(JSON.stringify({ mode, status: "restored", lifeId, backupPath }));
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  } else {
    throw new Error("模式必须是 dry-run、apply 或 restore");
  }
} finally {
  await database.close();
}
