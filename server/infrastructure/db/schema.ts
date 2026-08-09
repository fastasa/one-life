import { sql } from "drizzle-orm";
import {
  boolean,
  type AnyPgColumn,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import type { RoomGenerationParameters, RoomGeometry } from "../../../shared/contracts/world";
import type { RoomSceneDefinition } from "../../../shared/contracts/scene";
import type { PerceptionSnapshot, SoundEvent } from "../../../shared/contracts/perception";
import type {
  ConversationEntryType,
  ConversationMessageType,
  ConversationTurnStatus,
  ModelCallStatus,
  ModelPipeline,
} from "../../../shared/contracts/conversation";
import type { DecisionReceipt } from "../../../shared/contracts/personality";
import type { WorldEntityDefinition } from "../../../shared/contracts/worldEntity";
import type { CharacterStoredAppearance } from "../../../shared/contracts/observable";
import type {
  CharacterBatchFirstFacetKey,
  CharacterCovertRoleKey,
  CharacterPublicRoleKey,
  GenerateCharactersBatchSpecification,
  GenerationDomainKey,
} from "../../../shared/contracts/characterGeneration";
import type { OdorKey } from "../../../shared/contracts/olfaction";
import type { WorldEventFact } from "../../../shared/contracts/worldEvent";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
    .notNull()
    .defaultNow(),
};

export const identityUsers = pgTable(
  "identity_users",
  {
    id: uuid("id").primaryKey(),
    displayName: varchar("display_name", { length: 100 }).notNull(),
    identityKind: varchar("identity_kind", { length: 24 }).notNull(),
    ...timestamps,
  },
  (table) => [check("identity_users_kind_check", sql`${table.identityKind} in ('developer','player')`)],
);

export const lifeInstances = pgTable(
  "life_instances",
  {
    id: uuid("id").primaryKey(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => identityUsers.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 120 }).notNull(),
    status: varchar("status", { length: 24 }).notNull(),
    protagonistCharacterId: uuid("protagonist_character_id"),
    ...timestamps,
  },
  (table) => [
    index("life_instances_owner_user_id_idx").on(table.ownerUserId),
    check("life_instances_status_check", sql`${table.status} in ('active', 'ended')`),
  ],
);

export const simulationCharacters = pgTable(
  "simulation_characters",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id")
      .notNull()
      .references(() => lifeInstances.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    sexAtBirth: varchar("sex_at_birth", { length: 16 }).notNull(),
    birthAt: timestamp("birth_at", { withTimezone: true, mode: "string" }).notNull(),
    deathAt: timestamp("death_at", { withTimezone: true, mode: "string" }),
    creationMode: varchar("creation_mode", { length: 32 }).notNull(),
    generatorVersion: text("generator_version"),
    generationSeed: text("generation_seed"),
    ...timestamps,
  },
  (table) => [
    index("simulation_characters_life_id_idx").on(table.lifeId),
    check("simulation_characters_sex_check", sql`${table.sexAtBirth} in ('female', 'male')`),
    check(
      "simulation_characters_creation_mode_check",
      sql`${table.creationMode} in ('developer_defined', 'random_generated', 'random_birth')`,
    ),
  ],
);

export const simulationRooms = pgTable(
  "simulation_rooms",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id")
      .notNull()
      .references(() => lifeInstances.id, { onDelete: "cascade" }),
    templateKey: varchar("template_key", { length: 100 }).notNull(),
    templateVersion: integer("template_version").notNull(),
    generatorKey: varchar("generator_key", { length: 100 }).notNull(),
    generatorVersion: integer("generator_version").notNull(),
    parameters: jsonb("parameters").$type<RoomGenerationParameters>().notNull(),
    seed: varchar("seed", { length: 200 }).notNull(),
    geometry: jsonb("geometry").$type<RoomGeometry>().notNull(),
    finishTier: varchar("finish_tier", { length: 24 }).notNull(),
    ...timestamps,
  },
  (table) => [
    index("simulation_rooms_life_id_idx").on(table.lifeId),
    check(
      "simulation_rooms_finish_tier_check",
      sql`${table.finishTier} in ('bare', 'simple', 'comfortable', 'luxurious', 'opulent')`,
    ),
  ],
);

export const simulationWorldClocks = pgTable(
  "simulation_world_clocks",
  {
    lifeId: uuid("life_id")
      .primaryKey()
      .references(() => lifeInstances.id, { onDelete: "cascade" }),
    worldTime: timestamp("world_time", { withTimezone: true, mode: "string" }).notNull(),
    selectedRatePermille: integer("selected_rate_permille").notNull().default(1000),
    autoPauseDuringInteraction: boolean("auto_pause_during_interaction")
      .notNull()
      .default(false),
    automaticPauseReasons: jsonb("automatic_pause_reasons").$type<string[]>().notNull().default([]),
    fixedStepMilliseconds: integer("fixed_step_milliseconds").notNull().default(100),
    rulesVersion: integer("rules_version").notNull().default(1),
    ...timestamps,
  },
  (table) => [
    check(
      "simulation_world_clocks_rate_check",
      sql`${table.selectedRatePermille} in (0, 500, 1000, 1500, 2000)`,
    ),
    check(
      "simulation_world_clocks_step_check",
      sql`${table.fixedStepMilliseconds} > 0`,
    ),
    check("simulation_world_clocks_rules_version_check", sql`${table.rulesVersion} > 0`),
  ],
);

export const simulationMovementPaths = pgTable(
  "simulation_movement_paths",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    roomId: uuid("room_id").notNull().references(() => simulationRooms.id, { onDelete: "cascade" }),
    mode: varchar("mode", { length: 16 }).notNull(),
    start: jsonb("start").$type<{ xMeters: number; yMeters: number }>().notNull(),
    requestedTarget: jsonb("requested_target").$type<{ xMeters: number; yMeters: number }>().notNull(),
    resolvedTarget: jsonb("resolved_target").$type<{ xMeters: number; yMeters: number }>().notNull(),
    points: jsonb("points").$type<Array<{ xMeters: number; yMeters: number; cumulativeSeconds: number }>>().notNull(),
    gridCells: jsonb("grid_cells").$type<Array<{ column: number; row: number }>>().notNull(),
    estimatedWorldSeconds: doublePrecision("estimated_world_seconds").notNull(),
    baseSpeedMetersPerSecond: doublePrecision("base_speed_meters_per_second").notNull(),
    status: varchar("status", { length: 24 }).notNull(),
    navigationProjectionHash: varchar("navigation_projection_hash", { length: 64 }).notNull(),
    rulesVersion: integer("rules_version").notNull(),
    ...timestamps,
  },
  (table) => [
    index("simulation_movement_paths_life_id_idx").on(table.lifeId),
    index("simulation_movement_paths_actor_id_idx").on(table.actorId),
    check("simulation_movement_paths_mode_check", sql`${table.mode} in ('walk','run')`),
    check("simulation_movement_paths_status_check", sql`${table.status} in ('planned','active','completed','invalidated')`),
    check("simulation_movement_paths_duration_check", sql`${table.estimatedWorldSeconds} > 0`),
    check("simulation_movement_paths_speed_check", sql`${table.baseSpeedMetersPerSecond} > 0`),
    check("simulation_movement_paths_rules_check", sql`${table.rulesVersion} > 0`),
  ],
);

export const simulationRunningActions = pgTable(
  "simulation_running_actions",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id")
      .notNull()
      .references(() => lifeInstances.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    actionKey: varchar("action_key", { length: 64 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 120 }).notNull(),
    status: varchar("status", { length: 24 }).notNull(),
    occupiedChannels: jsonb("occupied_channels").$type<Record<string, number>>().notNull(),
    progress: doublePrecision("progress").notNull().default(0),
    durationWorldSeconds: doublePrecision("duration_world_seconds").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
    pathId: uuid("path_id").references(() => simulationMovementPaths.id, { onDelete: "restrict" }),
    startedAtWorldTime: timestamp("started_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    lastAdvancedAtWorldTime: timestamp("last_advanced_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    endedAtWorldTime: timestamp("ended_at_world_time", { withTimezone: true, mode: "string" }),
    interruptPolicyKey: varchar("interrupt_policy_key", { length: 64 }).notNull(),
    reasonCode: varchar("reason_code", { length: 100 }),
    rulesVersion: integer("rules_version").notNull(),
    checkpointVersion: integer("checkpoint_version").notNull().default(0),
    ...timestamps,
  },
  (table) => [
    index("simulation_running_actions_life_id_idx").on(table.lifeId),
    index("simulation_running_actions_actor_id_idx").on(table.actorId),
    uniqueIndex("simulation_running_actions_life_idempotency_idx").on(table.lifeId, table.idempotencyKey),
    check("simulation_running_actions_status_check", sql`${table.status} in ('planned','running','interrupted','failed','completed')`),
    check("simulation_running_actions_progress_check", sql`${table.progress} between 0 and 1`),
    check("simulation_running_actions_duration_check", sql`${table.durationWorldSeconds} > 0`),
    check("simulation_running_actions_rules_check", sql`${table.rulesVersion} > 0`),
    check("simulation_running_actions_checkpoint_check", sql`${table.checkpointVersion} >= 0`),
  ],
);

export const simulationRoomScenes = pgTable("simulation_room_scenes", {
  roomId: uuid("room_id")
    .primaryKey()
    .references(() => simulationRooms.id, { onDelete: "cascade" }),
  definition: jsonb("definition").$type<RoomSceneDefinition>().notNull(),
  ...timestamps,
});

export const worldEntityDefinitions = pgTable(
  "world_entity_definitions",
  {
    definitionKey: varchar("definition_key", { length: 120 }).notNull(),
    definitionVersion: integer("definition_version").notNull(),
    data: jsonb("data").$type<WorldEntityDefinition["data"]>().notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.definitionKey, table.definitionVersion] }),
    check("world_entity_definitions_version_check", sql`${table.definitionVersion} > 0`),
  ],
);

export const worldEntities = pgTable(
  "world_entities",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    definitionKey: varchar("definition_key", { length: 120 }).notNull(),
    definitionVersion: integer("definition_version").notNull(),
    instanceKey: varchar("instance_key", { length: 100 }).notNull(),
    lifecycle: varchar("lifecycle", { length: 24 }).notNull().default("active"),
    revision: integer("revision").notNull().default(0),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("world_entities_life_instance_unique").on(table.lifeId, table.instanceKey),
    index("world_entities_life_id_idx").on(table.lifeId),
    foreignKey({
      columns: [table.definitionKey, table.definitionVersion],
      foreignColumns: [worldEntityDefinitions.definitionKey, worldEntityDefinitions.definitionVersion],
      name: "world_entities_definition_fk",
    }).onDelete("restrict"),
    check("world_entities_lifecycle_check", sql`${table.lifecycle} in ('active','dormant','destroyed')`),
    check("world_entities_revision_check", sql`${table.revision} >= 0`),
  ],
);

/**
 * 角色领域身份与通用世界实体的一对一桥接。角色资料和空间仍由角色模块拥有，
 * 该表只让其他实体能够把角色作为 Location 父主体引用。
 */
export const worldEntityCharacterBindings = pgTable(
  "world_entity_character_bindings",
  {
    entityId: uuid("entity_id").primaryKey().references(() => worldEntities.id, { onDelete: "cascade" }),
    characterId: uuid("character_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("world_entity_character_bindings_character_unique").on(table.characterId),
  ],
);

export const worldEntityMigrationAudits = pgTable(
  "world_entity_migration_audits",
  {
    entityId: uuid("entity_id").notNull().references(() => worldEntities.id, { onDelete: "cascade" }),
    migrationKey: varchar("migration_key", { length: 120 }).notNull(),
    source: jsonb("source").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.entityId, table.migrationKey] }),
  ],
);

export const worldEntityLocations = pgTable(
  "world_entity_locations",
  {
    entityId: uuid("entity_id").primaryKey().references(() => worldEntities.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 24 }).notNull(),
    spaceId: uuid("space_id").references(() => simulationRooms.id, { onDelete: "cascade" }),
    parentEntityId: uuid("parent_entity_id").references((): AnyPgColumn => worldEntities.id, { onDelete: "restrict" }),
    relation: varchar("relation", { length: 24 }),
    slotKey: varchar("slot_key", { length: 100 }),
    xMeters: doublePrecision("x_meters"),
    yMeters: doublePrecision("y_meters"),
    elevationMeters: doublePrecision("elevation_meters"),
    rotationDegrees: doublePrecision("rotation_degrees"),
    relativeTransform: jsonb("relative_transform").$type<{
      xMeters: number;
      yMeters: number;
      elevationMeters: number;
      rotationDegrees: number;
    } | null>(),
    locationVersion: integer("location_version").notNull().default(0),
    ...timestamps,
  },
  (table) => [
    index("world_entity_locations_space_idx").on(table.spaceId),
    index("world_entity_locations_parent_idx").on(table.parentEntityId),
    check("world_entity_locations_kind_check", sql`${table.kind} in ('in_space','in_entity')`),
    check(
      "world_entity_locations_relation_check",
      sql`${table.relation} is null or ${table.relation} in ('contained','held','equipped','supported','attached')`,
    ),
    check("world_entity_locations_version_check", sql`${table.locationVersion} >= 0`),
    check(
      "world_entity_locations_shape_check",
      sql`(
        ${table.kind} = 'in_space'
        and ${table.spaceId} is not null
        and ${table.parentEntityId} is null
        and ${table.relation} is null
        and ${table.slotKey} is null
        and ${table.xMeters} is not null
        and ${table.yMeters} is not null
        and ${table.elevationMeters} is not null
        and ${table.rotationDegrees} is not null
        and ${table.relativeTransform} is null
      ) or (
        ${table.kind} = 'in_entity'
        and ${table.spaceId} is null
        and ${table.parentEntityId} is not null
        and ${table.relation} is not null
        and ${table.xMeters} is null
        and ${table.yMeters} is null
        and ${table.elevationMeters} is null
        and ${table.rotationDegrees} is null
      )`,
    ),
  ],
);

export const worldEntityComponentStates = pgTable(
  "world_entity_component_states",
  {
    entityId: uuid("entity_id").notNull().references(() => worldEntities.id, { onDelete: "cascade" }),
    componentKey: varchar("component_key", { length: 64 }).notNull(),
    schemaVersion: integer("schema_version").notNull(),
    componentRevision: integer("component_revision").notNull().default(0),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.entityId, table.componentKey] }),
    index("world_entity_component_states_component_idx").on(table.componentKey),
    check(
      "world_entity_component_states_key_check",
      sql`${table.componentKey} in ('openable','container','discoverability','mechanism','alarm')`,
    ),
    check("world_entity_component_states_schema_check", sql`${table.schemaVersion} > 0`),
    check("world_entity_component_states_revision_check", sql`${table.componentRevision} >= 0`),
  ],
);

export const simulationCharacterControls = pgTable(
  "simulation_character_controls",
  {
    characterId: uuid("character_id")
      .primaryKey()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    lifeId: uuid("life_id")
      .notNull()
      .references(() => lifeInstances.id, { onDelete: "cascade" }),
    controlMode: varchar("control_mode", { length: 24 }).notNull(),
    ...timestamps,
  },
  (table) => [
    index("simulation_character_controls_life_id_idx").on(table.lifeId),
    check(
      "simulation_character_controls_mode_check",
      sql`${table.controlMode} in ('player_direct', 'autonomous')`,
    ),
  ],
);

export const simulationCharacterProfiles = pgTable("simulation_character_profiles", {
  characterId: uuid("character_id")
    .primaryKey()
    .references(() => simulationCharacters.id, { onDelete: "cascade" }),
  expressionNotes: text("expression_notes").notNull().default(""),
  appearance: jsonb("appearance").$type<CharacterStoredAppearance | null>(),
  ...timestamps,
});

export const simulationCharacterFacets = pgTable(
  "simulation_character_facets",
  {
    characterId: uuid("character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    facetKey: varchar("facet_key", { length: 120 }).notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    generatorVersion: varchar("generator_version", { length: 80 }).notNull(),
    subSeed: varchar("sub_seed", { length: 240 }).notNull(),
    basisComponentKeys: jsonb("basis_component_keys").$type<string[]>().notNull(),
    basisDomainKeys: jsonb("basis_domain_keys").$type<GenerationDomainKey[]>().notNull(),
    materializedBy: varchar("materialized_by", { length: 32 }).notNull(),
    materializedAtWorldTime: timestamp("materialized_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.characterId, table.facetKey] }),
    index("simulation_character_facets_character_id_idx").on(table.characterId),
    check(
      "simulation_character_facets_materialized_by_check",
      sql`${table.materializedBy} in ('simulation','developer','migration','authored_anchor')`,
    ),
  ],
);

/** 世界事件是生成经历、真实行动与作者事件共用的唯一事实账本。 */
export const simulationWorldEvents = pgTable(
  "simulation_world_events",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    sourceKind: varchar("source_kind", { length: 32 }).notNull(),
    sourceKey: varchar("source_key", { length: 240 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("active"),
    revision: integer("revision").notNull().default(1),
    supersedesEventId: uuid("supersedes_event_id")
      .references((): AnyPgColumn => simulationWorldEvents.id, { onDelete: "restrict" }),
    actorCharacterId: uuid("actor_character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    actionKey: varchar("action_key", { length: 160 }).notNull(),
    summary: varchar("summary", { length: 500 }).notNull(),
    fact: jsonb("fact").$type<WorldEventFact>().notNull(),
    startedAtWorldTime: timestamp("started_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    endedAtWorldTime: timestamp("ended_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("simulation_world_events_life_source_unique").on(table.lifeId, table.sourceKind, table.sourceKey),
    index("simulation_world_events_life_time_idx").on(table.lifeId, table.startedAtWorldTime, table.endedAtWorldTime),
    index("simulation_world_events_actor_time_idx").on(table.actorCharacterId, table.startedAtWorldTime),
    check("simulation_world_events_source_check", sql`${table.sourceKind} in ('generated_history','runtime_action','authored')`),
    check("simulation_world_events_status_check", sql`${table.status} in ('active','superseded','retracted')`),
    check("simulation_world_events_time_check", sql`${table.startedAtWorldTime} <= ${table.endedAtWorldTime}`),
    check("simulation_world_events_revision_check", sql`${table.revision} > 0`),
  ],
);

export const simulationWorldEventRevisions = pgTable(
  "simulation_world_event_revisions",
  {
    id: uuid("id").primaryKey(),
    eventId: uuid("event_id").notNull().references(() => simulationWorldEvents.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    operation: varchar("operation", { length: 24 }).notNull(),
    fact: jsonb("fact").$type<WorldEventFact>(),
    reason: varchar("reason", { length: 500 }).notNull(),
    performedBy: varchar("performed_by", { length: 32 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("simulation_world_event_revisions_event_revision_unique").on(table.eventId, table.revision),
    check("simulation_world_event_revisions_revision_check", sql`${table.revision} > 0`),
    check("simulation_world_event_revisions_operation_check", sql`${table.operation} in ('created','corrected','retracted')`),
    check("simulation_world_event_revisions_performer_check", sql`${table.performedBy} in ('simulation','developer','migration','authored_anchor')`),
  ],
);

export const simulationWorldEventCharacters = pgTable(
  "simulation_world_event_characters",
  {
    eventId: uuid("event_id").notNull().references(() => simulationWorldEvents.id, { onDelete: "cascade" }),
    characterId: uuid("character_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    eventRole: varchar("event_role", { length: 40 }).notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.characterId, table.eventRole] }),
    index("simulation_world_event_characters_character_idx").on(table.characterId, table.eventId),
  ],
);

export const simulationWorldEventEntities = pgTable(
  "simulation_world_event_entities",
  {
    eventId: uuid("event_id").notNull().references(() => simulationWorldEvents.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id").notNull().references(() => worldEntities.id, { onDelete: "restrict" }),
    eventRole: varchar("event_role", { length: 40 }).notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.entityId, table.eventRole] }),
    index("simulation_world_event_entities_entity_idx").on(table.entityId, table.eventId),
  ],
);

export const simulationWorldEventPlaces = pgTable(
  "simulation_world_event_places",
  {
    eventId: uuid("event_id").notNull().references(() => simulationWorldEvents.id, { onDelete: "cascade" }),
    roomId: uuid("room_id").notNull().references(() => simulationRooms.id, { onDelete: "restrict" }),
    eventRole: varchar("event_role", { length: 40 }).notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.roomId, table.eventRole] }),
    index("simulation_world_event_places_room_idx").on(table.roomId, table.eventId),
  ],
);

export const simulationEntityOwnershipPeriods = pgTable(
  "simulation_entity_ownership_periods",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id").notNull().references(() => worldEntities.id, { onDelete: "restrict" }),
    ownerCharacterId: uuid("owner_character_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    ownershipKind: varchar("ownership_kind", { length: 24 }).notNull(),
    startedAtWorldTime: timestamp("started_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    endedAtWorldTime: timestamp("ended_at_world_time", { withTimezone: true, mode: "string" }),
    acquiredEventId: uuid("acquired_event_id").notNull().references(() => simulationWorldEvents.id, { onDelete: "cascade" }),
    relinquishedEventId: uuid("relinquished_event_id").references(() => simulationWorldEvents.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (table) => [
    index("simulation_entity_ownership_periods_entity_time_idx").on(table.entityId, table.startedAtWorldTime),
    uniqueIndex("simulation_entity_ownership_periods_active_unique").on(table.entityId).where(sql`${table.endedAtWorldTime} is null`),
    check("simulation_entity_ownership_periods_kind_check", sql`${table.ownershipKind} in ('owned','borrowed')`),
    check("simulation_entity_ownership_periods_time_check", sql`${table.endedAtWorldTime} is null or ${table.startedAtWorldTime} <= ${table.endedAtWorldTime}`),
  ],
);

/**
 * 关系证据不是“已经认识”的结论。不同事件在同一物件和时间段相交时，
 * 这里只记录可供后续关系玩法消费的弱线索；同一正式共同事件才可成为已确立证据。
 */
export const simulationCharacterRelationshipEvidence = pgTable(
  "simulation_character_relationship_evidence",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    leftCharacterId: uuid("left_character_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    rightCharacterId: uuid("right_character_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    evidenceKind: varchar("evidence_kind", { length: 48 }).notNull(),
    certainty: varchar("certainty", { length: 24 }).notNull(),
    strength: integer("strength").notNull(),
    sourceEventId: uuid("source_event_id").notNull().references(() => simulationWorldEvents.id, { onDelete: "cascade" }),
    relatedEventId: uuid("related_event_id").notNull().references(() => simulationWorldEvents.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("simulation_character_relationship_evidence_unique").on(
      table.leftCharacterId,
      table.rightCharacterId,
      table.evidenceKind,
      table.sourceEventId,
      table.relatedEventId,
    ),
    index("simulation_character_relationship_evidence_pair_idx").on(table.leftCharacterId, table.rightCharacterId),
    check("simulation_character_relationship_evidence_pair_check", sql`${table.leftCharacterId} < ${table.rightCharacterId}`),
    check("simulation_character_relationship_evidence_certainty_check", sql`${table.certainty} in ('possible','established')`),
    check("simulation_character_relationship_evidence_strength_check", sql`${table.strength} between 1 and 100`),
  ],
);

export const simulationCharacterRelationships = pgTable(
  "simulation_character_relationships",
  {
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    leftCharacterId: uuid("left_character_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    rightCharacterId: uuid("right_character_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 24 }).notNull(),
    strength: integer("strength").notNull(),
    familiarity: integer("familiarity").notNull(),
    evidenceKinds: jsonb("evidence_kinds").$type<string[]>().notNull(),
    evidenceCount: integer("evidence_count").notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.leftCharacterId, table.rightCharacterId] }),
    index("simulation_character_relationships_life_idx").on(table.lifeId),
    check("simulation_character_relationships_pair_check", sql`${table.leftCharacterId} < ${table.rightCharacterId}`),
    check("simulation_character_relationships_status_check", sql`${table.status} in ('possible','established')`),
    check("simulation_character_relationships_strength_check", sql`${table.strength} between 0 and 100`),
    check("simulation_character_relationships_familiarity_check", sql`${table.familiarity} between 0 and 100`),
    check("simulation_character_relationships_evidence_count_check", sql`${table.evidenceCount} > 0`),
  ],
);

export const simulationCharacterGenerationBatches = pgTable(
  "simulation_character_generation_batches",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id")
      .notNull()
      .references(() => lifeInstances.id, { onDelete: "cascade" }),
    idempotencyKey: varchar("idempotency_key", { length: 120 }).notNull(),
    batchSeed: varchar("batch_seed", { length: 240 }).notNull(),
    specification: jsonb("specification").$type<GenerateCharactersBatchSpecification>().notNull(),
    characterIds: jsonb("character_ids").$type<string[]>().notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("simulation_character_generation_batches_life_key_unique").on(table.lifeId, table.idempotencyKey),
  ],
);

export const simulationCharacterGenerationAnchors = pgTable(
  "simulation_character_generation_anchors",
  {
    characterId: uuid("character_id")
      .primaryKey()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    speciesKey: varchar("species_key", { length: 40 }).notNull(),
    foundationState: varchar("foundation_state", { length: 24 }).notNull(),
    firstFacetKey: varchar("first_facet_key", { length: 120 }).$type<CharacterBatchFirstFacetKey>().notNull(),
    commandConstraints: jsonb("command_constraints").$type<{
      publicRoleKey: CharacterPublicRoleKey;
      anchorDomainKeys: GenerationDomainKey[];
    }>().notNull(),
    privateTags: jsonb("private_tags").$type<CharacterCovertRoleKey[]>().notNull(),
    batchId: uuid("batch_id").references(() => simulationCharacterGenerationBatches.id, { onDelete: "set null" }),
    batchIndex: integer("batch_index"),
    ...timestamps,
  },
  (table) => [
    index("simulation_character_generation_anchors_batch_idx").on(table.batchId, table.batchIndex),
    check("simulation_character_generation_anchors_species_check", sql`${table.speciesKey} = 'human'`),
    check("simulation_character_generation_anchors_state_check", sql`${table.foundationState} in ('draft','active')`),
    check("simulation_character_generation_anchors_batch_index_check", sql`${table.batchIndex} is null or ${table.batchIndex} >= 0`),
  ],
);

export const simulationCharacterSpatialStates = pgTable(
  "simulation_character_spatial_states",
  {
    characterId: uuid("character_id")
      .primaryKey()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => simulationRooms.id, { onDelete: "cascade" }),
    xMeters: doublePrecision("x_meters").notNull(),
    yMeters: doublePrecision("y_meters").notNull(),
    facingDegrees: doublePrecision("facing_degrees").notNull(),
    occupancyRadiusMeters: doublePrecision("occupancy_radius_meters").notNull(),
    ...timestamps,
  },
  (table) => [
    index("simulation_character_spatial_states_room_id_idx").on(table.roomId),
    check(
      "simulation_character_spatial_states_facing_check",
      sql`${table.facingDegrees} >= 0 and ${table.facingDegrees} < 360`,
    ),
    check(
      "simulation_character_spatial_states_radius_check",
      sql`${table.occupancyRadiusMeters} > 0`,
    ),
  ],
);

export const simulationCharacterSenses = pgTable(
  "simulation_character_senses",
  {
    characterId: uuid("character_id")
      .primaryKey()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    fieldOfViewDegrees: doublePrecision("field_of_view_degrees").notNull(),
    maxVisionMeters: doublePrecision("max_vision_meters").notNull(),
    visionSensitivity: doublePrecision("vision_sensitivity").notNull(),
    hearingSensitivity: doublePrecision("hearing_sensitivity").notNull(),
    olfactorySensitivity: doublePrecision("olfactory_sensitivity").notNull().default(50),
    rulesVersion: integer("rules_version").notNull(),
    ...timestamps,
  },
  (table) => [
    check("simulation_character_senses_fov_check", sql`${table.fieldOfViewDegrees} between 10 and 360`),
    check("simulation_character_senses_vision_range_check", sql`${table.maxVisionMeters} > 0`),
    check("simulation_character_senses_vision_sensitivity_check", sql`${table.visionSensitivity} between 0 and 100`),
    check("simulation_character_senses_hearing_sensitivity_check", sql`${table.hearingSensitivity} between 0 and 100`),
    check("simulation_character_senses_olfactory_sensitivity_check", sql`${table.olfactorySensitivity} between 0 and 100`),
    check("simulation_character_senses_rules_check", sql`${table.rulesVersion} > 0`),
  ],
);

export const simulationOdorSources = pgTable(
  "simulation_odor_sources",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    roomId: uuid("room_id").notNull().references(() => simulationRooms.id, { onDelete: "cascade" }),
    sourceKind: varchar("source_kind", { length: 24 }).notNull(),
    sourceEntityId: uuid("source_entity_id").references(() => worldEntities.id, { onDelete: "cascade" }),
    xMeters: doublePrecision("x_meters"),
    yMeters: doublePrecision("y_meters"),
    odorKey: varchar("odor_key", { length: 48 }).$type<OdorKey>().notNull(),
    initialIntensity: doublePrecision("initial_intensity").notNull(),
    appliedAtWorldTime: timestamp("applied_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    decayPerWorldMinute: doublePrecision("decay_per_world_minute").notNull(),
    transmissionFactor: doublePrecision("transmission_factor").notNull().default(1),
    rulesVersion: integer("rules_version").notNull(),
    ...timestamps,
  },
  (table) => [
    index("simulation_odor_sources_life_room_idx").on(table.lifeId, table.roomId),
    index("simulation_odor_sources_entity_idx").on(table.sourceEntityId),
    check("simulation_odor_sources_kind_check", sql`${table.sourceKind} in ('entity','environment')`),
    check("simulation_odor_sources_intensity_check", sql`${table.initialIntensity} between 0 and 100`),
    check("simulation_odor_sources_decay_check", sql`${table.decayPerWorldMinute} > 0 and ${table.decayPerWorldMinute} <= 100`),
    check("simulation_odor_sources_transmission_check", sql`${table.transmissionFactor} between 0 and 1`),
    check("simulation_odor_sources_rules_check", sql`${table.rulesVersion} > 0`),
    check(
      "simulation_odor_sources_shape_check",
      sql`(${table.sourceKind} = 'entity' and ${table.sourceEntityId} is not null and ${table.xMeters} is null and ${table.yMeters} is null)
        or (${table.sourceKind} = 'environment' and ${table.sourceEntityId} is null and ${table.xMeters} is not null and ${table.yMeters} is not null)`,
    ),
  ],
);

export const simulationSoundEvents = pgTable(
  "simulation_sound_events",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    roomId: uuid("room_id").notNull().references(() => simulationRooms.id, { onDelete: "cascade" }),
    sourceCharacterId: uuid("source_character_id").references(() => simulationCharacters.id, { onDelete: "set null" }),
    position: jsonb("position").$type<SoundEvent["position"]>().notNull(),
    strength: doublePrecision("strength").notNull(),
    category: varchar("category", { length: 64 }).notNull(),
    factsByTier: jsonb("facts_by_tier").$type<SoundEvent["factsByTier"]>().notNull(),
    spokenContent: text("spoken_content"),
    startedAtWorldTime: timestamp("started_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    durationWorldSeconds: doublePrecision("duration_world_seconds").notNull(),
    alertLevel: integer("alert_level").notNull(),
    rulesVersion: integer("rules_version").notNull(),
    ...timestamps,
  },
  (table) => [
    index("simulation_sound_events_life_room_time_idx").on(table.lifeId, table.roomId, table.startedAtWorldTime),
    check("simulation_sound_events_strength_check", sql`${table.strength} between 0 and 100`),
    check("simulation_sound_events_duration_check", sql`${table.durationWorldSeconds} > 0 and ${table.durationWorldSeconds} <= 300`),
    check("simulation_sound_events_alert_check", sql`${table.alertLevel} between 0 and 3`),
    check("simulation_sound_events_rules_check", sql`${table.rulesVersion} > 0`),
  ],
);

export const simulationPerceptionSnapshots = pgTable(
  "simulation_perception_snapshots",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    roomId: uuid("room_id").notNull().references(() => simulationRooms.id, { onDelete: "cascade" }),
    worldTime: timestamp("world_time", { withTimezone: true, mode: "string" }).notNull(),
    trigger: jsonb("trigger").$type<PerceptionSnapshot["trigger"]>().notNull(),
    visibleFacts: jsonb("visible_facts").$type<PerceptionSnapshot["visibleFacts"]>().notNull(),
    audibleFacts: jsonb("audible_facts").$type<PerceptionSnapshot["audibleFacts"]>().notNull(),
    permittedIntentKeys: jsonb("permitted_intent_keys").$type<string[]>().notNull(),
    deduplicationHash: varchar("deduplication_hash", { length: 64 }).notNull(),
    rulesVersion: integer("rules_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (table) => [
    index("simulation_perception_snapshots_actor_time_idx").on(table.actorId, table.worldTime),
    index("simulation_perception_snapshots_dedup_idx").on(table.actorId, table.deduplicationHash),
    check("simulation_perception_snapshots_rules_check", sql`${table.rulesVersion} > 0`),
  ],
);

export const simulationCharacterObservationMemories = pgTable(
  "simulation_character_observation_memories",
  {
    observerCharacterId: uuid("observer_character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    targetCharacterId: uuid("target_character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    observedSex: varchar("observed_sex", { length: 16 }).notNull(),
    apparentAgeMinimumYears: integer("apparent_age_minimum_years").notNull(),
    apparentAgeMaximumYears: integer("apparent_age_maximum_years").notNull(),
    recognizedAtWorldTime: timestamp("recognized_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    rulesVersion: integer("rules_version").notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.observerCharacterId, table.targetCharacterId] }),
    index("simulation_character_observation_memories_target_idx").on(table.targetCharacterId),
    check("simulation_character_observation_memories_sex_check", sql`${table.observedSex} in ('female', 'male')`),
    check("simulation_character_observation_memories_age_min_check", sql`${table.apparentAgeMinimumYears} between 0 and 150`),
    check("simulation_character_observation_memories_age_max_check", sql`${table.apparentAgeMaximumYears} between 0 and 150`),
    check("simulation_character_observation_memories_age_order_check", sql`${table.apparentAgeMinimumYears} <= ${table.apparentAgeMaximumYears}`),
    check("simulation_character_observation_memories_rules_check", sql`${table.rulesVersion} > 0`),
  ],
);

export const simulationCharacterFacetKnowledge = pgTable(
  "simulation_character_facet_knowledge",
  {
    observerCharacterId: uuid("observer_character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    targetCharacterId: uuid("target_character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    facetKey: varchar("facet_key", { length: 120 }).notNull(),
    knowledgeLevel: integer("knowledge_level").notNull(),
    observedComponentKeys: jsonb("observed_component_keys").$type<string[]>().notNull(),
    observedFacts: jsonb("observed_facts").$type<string[]>().notNull(),
    sourceKinds: jsonb("source_kinds").$type<string[]>().notNull(),
    sourceReferences: jsonb("source_references").$type<string[]>().notNull(),
    firstObservedAtWorldTime: timestamp("first_observed_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    lastObservedAtWorldTime: timestamp("last_observed_at_world_time", { withTimezone: true, mode: "string" }).notNull(),
    rulesVersion: integer("rules_version").notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.observerCharacterId, table.targetCharacterId, table.facetKey] }),
    index("simulation_character_facet_knowledge_target_idx").on(table.targetCharacterId, table.facetKey),
    check("simulation_character_facet_knowledge_level_check", sql`${table.knowledgeLevel} between 1 and 3`),
    check("simulation_character_facet_knowledge_rules_check", sql`${table.rulesVersion} > 0`),
  ],
);

export const simulationCharacterSkills = pgTable(
  "simulation_character_skills",
  {
    characterId: uuid("character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    skillKey: varchar("skill_key", { length: 64 }).notNull(),
    level: integer("level").notNull(),
    experience: doublePrecision("experience").notNull().default(0),
    talent: varchar("talent", { length: 24 }).notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.characterId, table.skillKey] }),
    check("simulation_character_skills_level_check", sql`${table.level} between 0 and 20`),
    check("simulation_character_skills_experience_check", sql`${table.experience} >= 0`),
    check(
      "simulation_character_skills_talent_check",
      sql`${table.talent} in ('ordinary', 'gifted', 'exceptional')`,
    ),
  ],
);

export const simulationCharacterDecisionTendencies = pgTable(
  "simulation_character_decision_tendencies",
  {
    characterId: uuid("character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    tendencyKey: varchar("tendency_key", { length: 32 }).notNull(),
    value: doublePrecision("value").notNull(),
    confidence: doublePrecision("confidence").notNull(),
    sourceVersion: varchar("source_version", { length: 64 }).notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.characterId, table.tendencyKey] }),
    check(
      "simulation_character_decision_tendencies_value_check",
      sql`${table.value} between 0 and 100`,
    ),
    check(
      "simulation_character_decision_tendencies_confidence_check",
      sql`${table.confidence} between 0 and 100`,
    ),
    check(
      "simulation_character_decision_tendencies_key_check",
      sql`${table.tendencyKey} in ('trust','riskTolerance','autonomy','compassion','socialApproach','discipline')`,
    ),
  ],
);

export const simulationCharacterBodyParts = pgTable(
  "simulation_character_body_parts",
  {
    id: uuid("id").primaryKey(),
    characterId: uuid("character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    definitionKey: varchar("definition_key", { length: 64 }).notNull(),
    parentPartId: uuid("parent_part_id").references(
      (): AnyPgColumn => simulationCharacterBodyParts.id,
      { onDelete: "restrict" },
    ),
    development: doublePrecision("development").notNull(),
    integrity: doublePrecision("integrity").notNull(),
    lengthMm: doublePrecision("length_mm"),
    widthMm: doublePrecision("width_mm"),
    thicknessMm: doublePrecision("thickness_mm"),
    weightGrams: doublePrecision("weight_grams"),
    present: boolean("present").notNull().default(true),
    generatedByVersion: varchar("generated_by_version", { length: 64 }).notNull(),
    ...timestamps,
  },
  (table) => [
    index("simulation_character_body_parts_character_id_idx").on(table.characterId),
    uniqueIndex("simulation_character_body_parts_character_definition_idx").on(
      table.characterId,
      table.definitionKey,
    ),
    check("simulation_character_body_parts_development_check", sql`${table.development} between 0 and 100`),
    check("simulation_character_body_parts_integrity_check", sql`${table.integrity} between 0 and 100`),
  ],
);

export const simulationCharacterBodyConditions = pgTable(
  "simulation_character_body_conditions",
  {
    id: uuid("id").primaryKey(),
    characterId: uuid("character_id")
      .notNull()
      .references(() => simulationCharacters.id, { onDelete: "cascade" }),
    bodyPartId: uuid("body_part_id")
      .notNull()
      .references(() => simulationCharacterBodyParts.id, { onDelete: "cascade" }),
    conditionKey: varchar("condition_key", { length: 32 }).notNull(),
    affectedTissueKey: varchar("affected_tissue_key", { length: 64 }),
    severity: doublePrecision("severity").notNull(),
    pain: doublePrecision("pain").notNull(),
    bleedingRateMlPerMin: doublePrecision("bleeding_rate_ml_per_min").notNull(),
    infectionLevel: doublePrecision("infection_level").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "string" }).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "string" }),
    sourceEventId: uuid("source_event_id").notNull(),
    ...timestamps,
  },
  (table) => [
    index("simulation_character_body_conditions_character_id_idx").on(table.characterId),
    check("simulation_character_body_conditions_severity_check", sql`${table.severity} between 0 and 100`),
    check("simulation_character_body_conditions_pain_check", sql`${table.pain} between 0 and 100`),
    check("simulation_character_body_conditions_bleeding_check", sql`${table.bleedingRateMlPerMin} >= 0`),
    check("simulation_character_body_conditions_infection_check", sql`${table.infectionLevel} between 0 and 100`),
    check(
      "simulation_character_body_conditions_key_check",
      sql`${table.conditionKey} in ('bruise','laceration','fracture','sprain','burn','infection','amputation','pain','unconscious','fatigue')`,
    ),
  ],
);

export const conversationThreads = pgTable(
  "conversation_threads",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    nextSequence: integer("next_sequence").notNull().default(1),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("conversation_threads_life_id_unique").on(table.lifeId),
    check("conversation_threads_next_sequence_check", sql`${table.nextSequence} > 0`),
  ],
);

export const conversationTurns = pgTable(
  "conversation_turns",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id").notNull().references(() => conversationThreads.id, { onDelete: "cascade" }),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
    entryType: varchar("entry_type", { length: 32 }).$type<ConversationEntryType>().notNull(),
    actorId: uuid("actor_id").references(() => simulationCharacters.id, { onDelete: "set null" }),
    targetCharacterId: uuid("target_character_id").references(() => simulationCharacters.id, { onDelete: "set null" }),
    requestContent: text("request_content").notNull().default(""),
    requestPayload: jsonb("request_payload").$type<Record<string, unknown>>().notNull(),
    status: varchar("status", { length: 32 }).$type<ConversationTurnStatus>().notNull(),
    actionId: uuid("action_id").references(() => simulationRunningActions.id, { onDelete: "set null" }),
    perceptionSnapshotId: uuid("perception_snapshot_id").references(() => simulationPerceptionSnapshots.id, { onDelete: "set null" }),
    modelCallId: uuid("model_call_id"),
    errorCode: varchar("error_code", { length: 100 }),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "string" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("conversation_turns_life_idempotency_unique").on(table.lifeId, table.idempotencyKey),
    index("conversation_turns_conversation_created_idx").on(table.conversationId, table.createdAt),
    check("conversation_turns_entry_type_check", sql`${table.entryType} in ('map_click','direct_command','map_speech','character_request','world_perception')`),
    check("conversation_turns_status_check", sql`${table.status} in ('processing','action_started','awaiting_character_reply','completed','rejected','model_failed')`),
  ],
);

export const conversationMessages = pgTable(
  "conversation_messages",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id").notNull().references(() => conversationThreads.id, { onDelete: "cascade" }),
    turnId: uuid("turn_id").references(() => conversationTurns.id, { onDelete: "set null" }),
    messageType: varchar("message_type", { length: 24 }).$type<ConversationMessageType>().notNull(),
    content: text("content").notNull(),
    sourceRefId: uuid("source_ref_id"),
    visibleToCharacterIds: jsonb("visible_to_character_ids").$type<string[]>().notNull(),
    sequence: integer("sequence").notNull(),
    worldTime: timestamp("world_time", { withTimezone: true, mode: "string" }).notNull(),
    deduplicationKey: varchar("deduplication_key", { length: 220 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("conversation_messages_sequence_unique").on(table.conversationId, table.sequence),
    uniqueIndex("conversation_messages_dedup_unique").on(table.conversationId, table.deduplicationKey),
    index("conversation_messages_conversation_created_idx").on(table.conversationId, table.createdAt),
    check("conversation_messages_type_check", sql`${table.messageType} in ('player','character','world','action')`),
    check("conversation_messages_sequence_check", sql`${table.sequence} > 0`),
    check("conversation_messages_content_check", sql`length(${table.content}) > 0 and length(${table.content}) <= 8000`),
  ],
);

export const conversationModelCalls = pgTable(
  "conversation_model_calls",
  {
    id: uuid("id").primaryKey(),
    lifeId: uuid("life_id").notNull().references(() => lifeInstances.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").notNull().references(() => conversationThreads.id, { onDelete: "cascade" }),
    turnId: uuid("turn_id").notNull().references(() => conversationTurns.id, { onDelete: "cascade" }),
    characterId: uuid("character_id").references(() => simulationCharacters.id, { onDelete: "set null" }),
    pipeline: varchar("pipeline", { length: 32 }).$type<ModelPipeline>().notNull(),
    provider: varchar("provider", { length: 80 }).notNull(),
    model: varchar("model", { length: 160 }).notNull(),
    status: varchar("status", { length: 24 }).$type<ModelCallStatus>().notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 220 }).notNull(),
    continuityKey: varchar("continuity_key", { length: 220 }).notNull(),
    systemHash: varchar("system_hash", { length: 64 }).notNull(),
    messagePrefixHash: varchar("message_prefix_hash", { length: 64 }).notNull(),
    requestEnvelopeHash: varchar("request_envelope_hash", { length: 64 }).notNull(),
    firstDiffSource: varchar("first_diff_source", { length: 80 }),
    responseContent: text("response_content"),
    responseIntentKey: varchar("response_intent_key", { length: 80 }),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheCreationTokens: integer("cache_creation_tokens").notNull().default(0),
    usageEvidence: varchar("usage_evidence", { length: 32 }).notNull(),
    errorCode: varchar("error_code", { length: 100 }),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "string" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("conversation_model_calls_idempotency_unique").on(table.lifeId, table.idempotencyKey),
    index("conversation_model_calls_turn_idx").on(table.turnId, table.createdAt),
    check("conversation_model_calls_pipeline_check", sql`${table.pipeline} in ('action_translator','character_reply')`),
    check("conversation_model_calls_status_check", sql`${table.status} in ('pending','succeeded','failed','blocked')`),
    check("conversation_model_calls_usage_check", sql`${table.inputTokens} >= 0 and ${table.outputTokens} >= 0 and ${table.cacheReadTokens} >= 0 and ${table.cacheCreationTokens} >= 0`),
    check("conversation_model_calls_evidence_check", sql`${table.usageEvidence} in ('provider_reported','provider_usage_missing','not_called')`),
  ],
);

export const modelProviderPresets = pgTable(
  "model_provider_presets",
  {
    id: uuid("id").primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    providerType: varchar("provider_type", { length: 40 }).notNull(),
    baseUrl: text("base_url"),
    apiKeyCiphertext: text("api_key_ciphertext"),
    model: varchar("model", { length: 160 }).notNull(),
    timeoutMilliseconds: integer("timeout_milliseconds").notNull().default(120_000),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("model_provider_presets_name_unique").on(table.name),
    check("model_provider_presets_provider_check", sql`${table.providerType} in ('openai-compatible','codex-subscription')`),
    check("model_provider_presets_timeout_check", sql`${table.timeoutMilliseconds} between 1000 and 600000`),
  ],
);

export const modelUsageSettings = pgTable(
  "model_usage_settings",
  {
    pipeline: varchar("pipeline", { length: 32 }).$type<ModelPipeline>().primaryKey(),
    presetId: uuid("preset_id").references(() => modelProviderPresets.id, { onDelete: "set null" }),
    model: varchar("model", { length: 160 }),
    reasoningEffort: varchar("reasoning_effort", { length: 24 }),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (table) => [
    check("model_usage_settings_pipeline_check", sql`${table.pipeline} in ('action_translator','character_reply')`),
    check("model_usage_settings_effort_check", sql`${table.reasoningEffort} is null or ${table.reasoningEffort} in ('minimal','low','medium','high','xhigh')`),
  ],
);

export const simulationDecisionReceipts = pgTable(
  "simulation_decision_receipts",
  {
    id: uuid("id").primaryKey(),
    turnId: uuid("turn_id").notNull().references(() => conversationTurns.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").notNull().references(() => simulationCharacters.id, { onDelete: "cascade" }),
    decisionKey: varchar("decision_key", { length: 100 }).notNull(),
    eligibleOptions: jsonb("eligible_options").$type<DecisionReceipt["eligibleOptions"]>().notNull(),
    rejectedOptions: jsonb("rejected_options").$type<DecisionReceipt["rejectedOptions"]>().notNull(),
    tendencyInputs: jsonb("tendency_inputs").$type<DecisionReceipt["tendencyInputs"]>().notNull(),
    contextModifiers: jsonb("context_modifiers").$type<DecisionReceipt["contextModifiers"]>().notNull(),
    probabilityOrWeights: jsonb("probability_or_weights").$type<DecisionReceipt["probabilityOrWeights"]>().notNull(),
    randomSample: doublePrecision("random_sample").notNull(),
    selectedOptionKey: varchar("selected_option_key", { length: 100 }),
    ruleVersion: integer("rule_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("simulation_decision_receipts_turn_decision_unique").on(table.turnId, table.decisionKey),
    check("simulation_decision_receipts_random_check", sql`${table.randomSample} between 0 and 1`),
    check("simulation_decision_receipts_rules_check", sql`${table.ruleVersion} > 0`),
  ],
);

export const databaseSchema = {
  identityUsers,
  lifeInstances,
  simulationCharacters,
  simulationCharacterControls,
  simulationCharacterProfiles,
  simulationCharacterFacets,
  simulationWorldEvents,
  simulationWorldEventRevisions,
  simulationWorldEventCharacters,
  simulationWorldEventEntities,
  simulationWorldEventPlaces,
  simulationEntityOwnershipPeriods,
  simulationCharacterRelationshipEvidence,
  simulationCharacterRelationships,
  simulationCharacterGenerationBatches,
  simulationCharacterGenerationAnchors,
  simulationCharacterSpatialStates,
  simulationCharacterSenses,
  simulationOdorSources,
  simulationCharacterSkills,
  simulationCharacterDecisionTendencies,
  simulationCharacterBodyParts,
  simulationCharacterBodyConditions,
  simulationRooms,
  simulationRoomScenes,
  worldEntityDefinitions,
  worldEntities,
  worldEntityCharacterBindings,
  worldEntityMigrationAudits,
  worldEntityLocations,
  worldEntityComponentStates,
  simulationWorldClocks,
  simulationMovementPaths,
  simulationRunningActions,
  simulationSoundEvents,
  simulationPerceptionSnapshots,
  simulationCharacterObservationMemories,
  simulationCharacterFacetKnowledge,
  conversationThreads,
  conversationTurns,
  conversationMessages,
  conversationModelCalls,
  modelProviderPresets,
  modelUsageSettings,
  simulationDecisionReceipts,
};
