CREATE TABLE "conversation_threads" (
  "id" uuid PRIMARY KEY,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "next_sequence" integer DEFAULT 1 NOT NULL CHECK ("next_sequence" > 0),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "conversation_threads_life_id_unique" ON "conversation_threads" ("life_id");

CREATE TABLE "conversation_turns" (
  "id" uuid PRIMARY KEY,
  "conversation_id" uuid NOT NULL REFERENCES "conversation_threads"("id") ON DELETE cascade,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "idempotency_key" varchar(160) NOT NULL,
  "entry_type" varchar(32) NOT NULL CHECK ("entry_type" in ('map_click','direct_command','map_speech','character_request','world_perception')),
  "actor_id" uuid REFERENCES "simulation_characters"("id") ON DELETE set null,
  "target_character_id" uuid REFERENCES "simulation_characters"("id") ON DELETE set null,
  "request_content" text DEFAULT '' NOT NULL,
  "request_payload" jsonb NOT NULL,
  "status" varchar(32) NOT NULL CHECK ("status" in ('processing','action_started','awaiting_character_reply','completed','rejected','model_failed')),
  "action_id" uuid REFERENCES "simulation_running_actions"("id") ON DELETE set null,
  "perception_snapshot_id" uuid REFERENCES "simulation_perception_snapshots"("id") ON DELETE set null,
  "model_call_id" uuid,
  "error_code" varchar(100),
  "completed_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "conversation_turns_life_idempotency_unique" ON "conversation_turns" ("life_id", "idempotency_key");
CREATE INDEX "conversation_turns_conversation_created_idx" ON "conversation_turns" ("conversation_id", "created_at");

CREATE TABLE "conversation_messages" (
  "id" uuid PRIMARY KEY,
  "conversation_id" uuid NOT NULL REFERENCES "conversation_threads"("id") ON DELETE cascade,
  "turn_id" uuid REFERENCES "conversation_turns"("id") ON DELETE set null,
  "message_type" varchar(24) NOT NULL CHECK ("message_type" in ('player','character','world','action')),
  "content" text NOT NULL CHECK (length("content") > 0 AND length("content") <= 8000),
  "source_ref_id" uuid,
  "visible_to_character_ids" jsonb NOT NULL,
  "sequence" integer NOT NULL CHECK ("sequence" > 0),
  "world_time" timestamptz NOT NULL,
  "deduplication_key" varchar(220) NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "conversation_messages_sequence_unique" ON "conversation_messages" ("conversation_id", "sequence");
CREATE UNIQUE INDEX "conversation_messages_dedup_unique" ON "conversation_messages" ("conversation_id", "deduplication_key");
CREATE INDEX "conversation_messages_conversation_created_idx" ON "conversation_messages" ("conversation_id", "created_at");

CREATE TABLE "conversation_model_calls" (
  "id" uuid PRIMARY KEY,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "conversation_id" uuid NOT NULL REFERENCES "conversation_threads"("id") ON DELETE cascade,
  "turn_id" uuid NOT NULL REFERENCES "conversation_turns"("id") ON DELETE cascade,
  "character_id" uuid REFERENCES "simulation_characters"("id") ON DELETE set null,
  "pipeline" varchar(32) NOT NULL CHECK ("pipeline" in ('action_translator','character_reply')),
  "provider" varchar(80) NOT NULL,
  "model" varchar(160) NOT NULL,
  "status" varchar(24) NOT NULL CHECK ("status" in ('pending','succeeded','failed','blocked')),
  "idempotency_key" varchar(220) NOT NULL,
  "continuity_key" varchar(220) NOT NULL,
  "system_hash" varchar(64) NOT NULL,
  "message_prefix_hash" varchar(64) NOT NULL,
  "request_envelope_hash" varchar(64) NOT NULL,
  "first_diff_source" varchar(80),
  "response_content" text,
  "response_intent_key" varchar(80),
  "input_tokens" integer DEFAULT 0 NOT NULL,
  "output_tokens" integer DEFAULT 0 NOT NULL,
  "cache_read_tokens" integer DEFAULT 0 NOT NULL,
  "cache_creation_tokens" integer DEFAULT 0 NOT NULL,
  "usage_evidence" varchar(32) NOT NULL CHECK ("usage_evidence" in ('provider_reported','provider_usage_missing','not_called')),
  "error_code" varchar(100),
  "completed_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0 AND "cache_read_tokens" >= 0 AND "cache_creation_tokens" >= 0)
);
CREATE UNIQUE INDEX "conversation_model_calls_idempotency_unique" ON "conversation_model_calls" ("life_id", "idempotency_key");
CREATE INDEX "conversation_model_calls_turn_idx" ON "conversation_model_calls" ("turn_id", "created_at");

ALTER TABLE "conversation_turns"
  ADD CONSTRAINT "conversation_turns_model_call_fk"
  FOREIGN KEY ("model_call_id") REFERENCES "conversation_model_calls"("id") ON DELETE set null;

CREATE TABLE "simulation_decision_receipts" (
  "id" uuid PRIMARY KEY,
  "turn_id" uuid NOT NULL REFERENCES "conversation_turns"("id") ON DELETE cascade,
  "actor_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "decision_key" varchar(100) NOT NULL,
  "eligible_options" jsonb NOT NULL,
  "rejected_options" jsonb NOT NULL,
  "tendency_inputs" jsonb NOT NULL,
  "context_modifiers" jsonb NOT NULL,
  "probability_or_weights" jsonb NOT NULL,
  "random_sample" double precision NOT NULL CHECK ("random_sample" between 0 and 1),
  "selected_option_key" varchar(100),
  "rule_version" integer NOT NULL CHECK ("rule_version" > 0),
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "simulation_decision_receipts_turn_decision_unique" ON "simulation_decision_receipts" ("turn_id", "decision_key");
