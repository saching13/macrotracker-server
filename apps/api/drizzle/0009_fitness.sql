CREATE TABLE "app"."fit_body_measurements" (
	"id" text NOT NULL,
	"date" date NOT NULL,
	"bf_percent" double precision,
	"lean_mass_kg" double precision,
	"neck_cm" double precision,
	"shoulder_cm" double precision,
	"chest_cm" double precision,
	"left_bicep_cm" double precision,
	"right_bicep_cm" double precision,
	"left_forearm_cm" double precision,
	"right_forearm_cm" double precision,
	"abdomen_cm" double precision,
	"waist_cm" double precision,
	"hips_cm" double precision,
	"left_thigh_cm" double precision,
	"right_thigh_cm" double precision,
	"left_calf_cm" double precision,
	"right_calf_cm" double precision,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_body_measurements_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_body_measurements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_catalog" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"equipment" text NOT NULL,
	"primary_muscle" text NOT NULL,
	"secondary_muscles" text[] NOT NULL,
	"aliases" text[] NOT NULL,
	"category" text NOT NULL,
	"instructions" text[] NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."fit_catalog" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_exercises" (
	"id" text NOT NULL,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"equipment" text NOT NULL,
	"primary_muscle" text NOT NULL,
	"secondary_muscles" text[] DEFAULT '{}'::text[] NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"notes" text,
	"pinned_note" text,
	"warmup_scheme" jsonb,
	"source" text DEFAULT 'custom' NOT NULL,
	"catalog_id" text,
	"archived" boolean DEFAULT false NOT NULL,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_exercises_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_exercises" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_progress_photos" (
	"id" text NOT NULL,
	"date" date NOT NULL,
	"pose" text NOT NULL,
	"blob_sha256" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"content_type" text NOT NULL,
	"note" text,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_progress_photos_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_progress_photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_routine_exercises" (
	"id" text NOT NULL,
	"routine_id" text NOT NULL,
	"exercise_id" text NOT NULL,
	"alternates" text[] DEFAULT '{}'::text[] NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"superset_group" integer,
	"rest_seconds" integer,
	"notes" text,
	"progression" jsonb,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_routine_exercises_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_routine_exercises" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_routine_folders" (
	"id" text NOT NULL,
	"title" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_routine_folders_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_routine_folders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_routine_sets" (
	"id" text NOT NULL,
	"routine_exercise_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"type" text DEFAULT 'normal' NOT NULL,
	"reps_min" integer,
	"reps_max" integer,
	"weight_kg" double precision,
	"duration_s" double precision,
	"distance_m" double precision,
	"rpe_target" double precision,
	"rir_target" integer,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_routine_sets_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_routine_sets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_routines" (
	"id" text NOT NULL,
	"folder_id" text,
	"title" text NOT NULL,
	"notes" text,
	"position" integer DEFAULT 0 NOT NULL,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_routines_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_routines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_schedule" (
	"id" text NOT NULL,
	"mode" text NOT NULL,
	"week_start" text DEFAULT 'mon' NOT NULL,
	"slots" jsonb NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_schedule_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_schedule" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_schedule_moves" (
	"id" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_schedule_moves_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_schedule_moves" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_settings" (
	"id" text NOT NULL,
	"modules" jsonb NOT NULL,
	"unit_weight" text DEFAULT 'kg' NOT NULL,
	"unit_distance" text DEFAULT 'km' NOT NULL,
	"unit_length" text DEFAULT 'cm' NOT NULL,
	"weight_step" double precision DEFAULT 2.5 NOT NULL,
	"weight_step_unit" text DEFAULT 'kg' NOT NULL,
	"warmup_scheme" jsonb,
	"goal_weight_min_kg" double precision,
	"goal_weight_max_kg" double precision,
	"default_rest_seconds" integer,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_settings_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_workout_exercises" (
	"id" text NOT NULL,
	"workout_id" text NOT NULL,
	"exercise_id" text NOT NULL,
	"exercise_title" text NOT NULL,
	"substituted_for" text,
	"position" integer DEFAULT 0 NOT NULL,
	"superset_group" integer,
	"notes" text,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_workout_exercises_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_workout_exercises" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_workout_sets" (
	"id" text NOT NULL,
	"workout_exercise_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"type" text DEFAULT 'normal' NOT NULL,
	"weight_kg" double precision,
	"reps" integer,
	"duration_s" double precision,
	"distance_m" double precision,
	"rpe" double precision,
	"rir" integer,
	"custom_metric" double precision,
	"completed_at" text,
	"target_weight_kg" double precision,
	"target_reps" integer,
	"target_reason" text,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_workout_sets_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_workout_sets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fit_workouts" (
	"id" text NOT NULL,
	"routine_id" text,
	"schedule_slot" text,
	"title" text NOT NULL,
	"notes" text,
	"started_at" text NOT NULL,
	"ended_at" text,
	"local_date" date NOT NULL,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_workouts_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_workouts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."fit_body_measurements" ADD CONSTRAINT "fit_body_measurements_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_exercises" ADD CONSTRAINT "fit_exercises_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_progress_photos" ADD CONSTRAINT "fit_progress_photos_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_routine_exercises" ADD CONSTRAINT "fit_routine_exercises_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_routine_folders" ADD CONSTRAINT "fit_routine_folders_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_routine_sets" ADD CONSTRAINT "fit_routine_sets_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_routines" ADD CONSTRAINT "fit_routines_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_schedule" ADD CONSTRAINT "fit_schedule_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_schedule_moves" ADD CONSTRAINT "fit_schedule_moves_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_settings" ADD CONSTRAINT "fit_settings_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_workout_exercises" ADD CONSTRAINT "fit_workout_exercises_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_workout_sets" ADD CONSTRAINT "fit_workout_sets_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fit_workouts" ADD CONSTRAINT "fit_workouts_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fit_body_measurements_rev_idx" ON "app"."fit_body_measurements" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_body_measurements_date_idx" ON "app"."fit_body_measurements" USING btree ("user_id","date");--> statement-breakpoint
CREATE INDEX "fit_exercises_rev_idx" ON "app"."fit_exercises" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_progress_photos_rev_idx" ON "app"."fit_progress_photos" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_progress_photos_date_idx" ON "app"."fit_progress_photos" USING btree ("user_id","date");--> statement-breakpoint
CREATE INDEX "fit_routine_exercises_rev_idx" ON "app"."fit_routine_exercises" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_routine_exercises_routine_idx" ON "app"."fit_routine_exercises" USING btree ("user_id","routine_id");--> statement-breakpoint
CREATE INDEX "fit_routine_folders_rev_idx" ON "app"."fit_routine_folders" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_routine_sets_rev_idx" ON "app"."fit_routine_sets" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_routine_sets_exercise_idx" ON "app"."fit_routine_sets" USING btree ("user_id","routine_exercise_id");--> statement-breakpoint
CREATE INDEX "fit_routines_rev_idx" ON "app"."fit_routines" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_schedule_rev_idx" ON "app"."fit_schedule" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_schedule_moves_rev_idx" ON "app"."fit_schedule_moves" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_settings_rev_idx" ON "app"."fit_settings" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_workout_exercises_rev_idx" ON "app"."fit_workout_exercises" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_workout_exercises_workout_idx" ON "app"."fit_workout_exercises" USING btree ("user_id","workout_id");--> statement-breakpoint
CREATE INDEX "fit_workout_exercises_exercise_idx" ON "app"."fit_workout_exercises" USING btree ("user_id","exercise_id");--> statement-breakpoint
CREATE INDEX "fit_workout_sets_rev_idx" ON "app"."fit_workout_sets" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_workout_sets_exercise_idx" ON "app"."fit_workout_sets" USING btree ("user_id","workout_exercise_id");--> statement-breakpoint
CREATE INDEX "fit_workouts_rev_idx" ON "app"."fit_workouts" USING btree ("user_id","rev");--> statement-breakpoint
CREATE INDEX "fit_workouts_date_idx" ON "app"."fit_workouts" USING btree ("user_id","local_date");--> statement-breakpoint
CREATE POLICY "fit_body_measurements_owner" ON "app"."fit_body_measurements" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_body_measurements"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_body_measurements"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_catalog_read" ON "app"."fit_catalog" AS PERMISSIVE FOR SELECT TO public USING (nullif(current_setting('app.user_id', true), '')::uuid is not null);--> statement-breakpoint
CREATE POLICY "fit_exercises_owner" ON "app"."fit_exercises" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_exercises"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_exercises"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_progress_photos_owner" ON "app"."fit_progress_photos" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_progress_photos"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_progress_photos"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_routine_exercises_owner" ON "app"."fit_routine_exercises" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_routine_exercises"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_routine_exercises"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_routine_folders_owner" ON "app"."fit_routine_folders" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_routine_folders"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_routine_folders"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_routine_sets_owner" ON "app"."fit_routine_sets" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_routine_sets"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_routine_sets"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_routines_owner" ON "app"."fit_routines" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_routines"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_routines"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_schedule_owner" ON "app"."fit_schedule" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_schedule"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_schedule"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_schedule_moves_owner" ON "app"."fit_schedule_moves" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_schedule_moves"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_schedule_moves"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_settings_owner" ON "app"."fit_settings" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_settings"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_settings"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_workout_exercises_owner" ON "app"."fit_workout_exercises" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_workout_exercises"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_workout_exercises"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_workout_sets_owner" ON "app"."fit_workout_sets" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_workout_sets"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_workout_sets"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fit_workouts_owner" ON "app"."fit_workouts" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_workouts"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_workouts"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);