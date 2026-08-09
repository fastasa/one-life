CREATE TABLE "identity_users" (
  "id" uuid PRIMARY KEY NOT NULL,
  "display_name" varchar(100) NOT NULL,
  "identity_kind" varchar(24) NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "identity_users_kind_check" CHECK ("identity_kind" in ('developer'))
);
--> statement-breakpoint
CREATE TABLE "life_instances" (
  "id" uuid PRIMARY KEY NOT NULL,
  "owner_user_id" uuid NOT NULL,
  "name" varchar(120) NOT NULL,
  "status" varchar(24) NOT NULL,
  "protagonist_character_id" uuid,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "life_instances_status_check" CHECK ("status" in ('active', 'ended'))
);
--> statement-breakpoint
CREATE TABLE "simulation_characters" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL,
  "name" varchar(100) NOT NULL,
  "sex_at_birth" varchar(16) NOT NULL,
  "birth_at" timestamptz NOT NULL,
  "death_at" timestamptz,
  "creation_mode" varchar(32) NOT NULL,
  "generator_version" text,
  "generation_seed" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_characters_sex_check" CHECK ("sex_at_birth" in ('female', 'male')),
  CONSTRAINT "simulation_characters_creation_mode_check" CHECK ("creation_mode" in ('developer_defined', 'random_birth'))
);
--> statement-breakpoint
CREATE TABLE "simulation_rooms" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL,
  "template_key" varchar(100) NOT NULL,
  "template_version" integer NOT NULL,
  "generator_key" varchar(100) NOT NULL,
  "generator_version" integer NOT NULL,
  "parameters" jsonb NOT NULL,
  "seed" varchar(200) NOT NULL,
  "geometry" jsonb NOT NULL,
  "finish_tier" varchar(24) NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_rooms_finish_tier_check" CHECK ("finish_tier" in ('bare', 'simple', 'comfortable', 'luxurious', 'opulent'))
);
--> statement-breakpoint
ALTER TABLE "life_instances" ADD CONSTRAINT "life_instances_owner_user_id_identity_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "identity_users"("id") ON DELETE restrict;
--> statement-breakpoint
ALTER TABLE "simulation_characters" ADD CONSTRAINT "simulation_characters_life_id_life_instances_id_fk" FOREIGN KEY ("life_id") REFERENCES "life_instances"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "simulation_rooms" ADD CONSTRAINT "simulation_rooms_life_id_life_instances_id_fk" FOREIGN KEY ("life_id") REFERENCES "life_instances"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "life_instances" ADD CONSTRAINT "life_instances_protagonist_character_id_simulation_characters_id_fk" FOREIGN KEY ("protagonist_character_id") REFERENCES "simulation_characters"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX "life_instances_owner_user_id_idx" ON "life_instances" USING btree ("owner_user_id");
--> statement-breakpoint
CREATE INDEX "simulation_characters_life_id_idx" ON "simulation_characters" USING btree ("life_id");
--> statement-breakpoint
CREATE INDEX "simulation_rooms_life_id_idx" ON "simulation_rooms" USING btree ("life_id");
