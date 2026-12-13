CREATE TABLE `fit_body_measurements` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`bf_percent` real,
	`lean_mass_kg` real,
	`neck_cm` real,
	`shoulder_cm` real,
	`chest_cm` real,
	`left_bicep_cm` real,
	`right_bicep_cm` real,
	`left_forearm_cm` real,
	`right_forearm_cm` real,
	`abdomen_cm` real,
	`waist_cm` real,
	`hips_cm` real,
	`left_thigh_cm` real,
	`right_thigh_cm` real,
	`left_calf_cm` real,
	`right_calf_cm` real
);
--> statement-breakpoint
CREATE INDEX `fit_body_measurements_date_idx` ON `fit_body_measurements` (`date`);--> statement-breakpoint
CREATE TABLE `fit_exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`type` text NOT NULL,
	`equipment` text NOT NULL,
	`primary_muscle` text NOT NULL,
	`secondary_muscles` text NOT NULL,
	`aliases` text NOT NULL,
	`notes` text,
	`pinned_note` text,
	`warmup_scheme` text,
	`source` text NOT NULL,
	`catalog_id` text,
	`archived` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `fit_progress_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`pose` text NOT NULL,
	`blob_sha256` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`content_type` text NOT NULL,
	`note` text
);
--> statement-breakpoint
CREATE INDEX `fit_progress_photos_date_idx` ON `fit_progress_photos` (`date`);--> statement-breakpoint
CREATE TABLE `fit_routine_exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`routine_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`alternates` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`superset_group` integer,
	`rest_seconds` integer,
	`notes` text,
	`progression` text
);
--> statement-breakpoint
CREATE INDEX `fit_routine_exercises_routine_idx` ON `fit_routine_exercises` (`routine_id`);--> statement-breakpoint
CREATE TABLE `fit_routine_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `fit_routine_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`routine_exercise_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`type` text NOT NULL,
	`reps_min` integer,
	`reps_max` integer,
	`weight_kg` real,
	`duration_s` real,
	`distance_m` real,
	`rpe_target` real,
	`rir_target` integer
);
--> statement-breakpoint
CREATE INDEX `fit_routine_sets_exercise_idx` ON `fit_routine_sets` (`routine_exercise_id`);--> statement-breakpoint
CREATE TABLE `fit_routines` (
	`id` text PRIMARY KEY NOT NULL,
	`folder_id` text,
	`title` text NOT NULL,
	`notes` text,
	`position` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `fit_schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`mode` text NOT NULL,
	`week_start` text NOT NULL,
	`slots` text NOT NULL,
	`active` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `fit_schedule_moves` (
	`id` text PRIMARY KEY NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `fit_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`modules` text NOT NULL,
	`unit_weight` text NOT NULL,
	`unit_distance` text NOT NULL,
	`unit_length` text NOT NULL,
	`weight_step` real NOT NULL,
	`weight_step_unit` text NOT NULL,
	`warmup_scheme` text,
	`goal_weight_min_kg` real,
	`goal_weight_max_kg` real,
	`default_rest_seconds` integer
);
--> statement-breakpoint
CREATE TABLE `fit_workout_exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`workout_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`exercise_title` text NOT NULL,
	`substituted_for` text,
	`position` integer DEFAULT 0 NOT NULL,
	`superset_group` integer,
	`notes` text
);
--> statement-breakpoint
CREATE INDEX `fit_workout_exercises_workout_idx` ON `fit_workout_exercises` (`workout_id`);--> statement-breakpoint
CREATE INDEX `fit_workout_exercises_exercise_idx` ON `fit_workout_exercises` (`exercise_id`);--> statement-breakpoint
CREATE TABLE `fit_workout_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`workout_exercise_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`type` text NOT NULL,
	`weight_kg` real,
	`reps` integer,
	`duration_s` real,
	`distance_m` real,
	`rpe` real,
	`rir` integer,
	`custom_metric` real,
	`completed_at` text,
	`target_weight_kg` real,
	`target_reps` integer,
	`target_reason` text
);
--> statement-breakpoint
CREATE INDEX `fit_workout_sets_exercise_idx` ON `fit_workout_sets` (`workout_exercise_id`);--> statement-breakpoint
CREATE TABLE `fit_workouts` (
	`id` text PRIMARY KEY NOT NULL,
	`routine_id` text,
	`schedule_slot` text,
	`title` text NOT NULL,
	`notes` text,
	`started_at` text NOT NULL,
	`ended_at` text,
	`local_date` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `fit_workouts_date_idx` ON `fit_workouts` (`local_date`);--> statement-breakpoint
CREATE TABLE `sync_outbox` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`change_id` text NOT NULL,
	`tbl` text NOT NULL,
	`row_id` text NOT NULL,
	`op` text NOT NULL,
	`changed_at` text NOT NULL,
	`row` text,
	`base_rev` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_outbox_change_id_unique` ON `sync_outbox` (`change_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sync_outbox_row_idx` ON `sync_outbox` (`tbl`,`row_id`);--> statement-breakpoint
CREATE TABLE `sync_rejected` (
	`change_id` text PRIMARY KEY NOT NULL,
	`tbl` text NOT NULL,
	`row_id` text NOT NULL,
	`code` text NOT NULL,
	`message` text NOT NULL,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_row_revs` (
	`tbl` text NOT NULL,
	`row_id` text NOT NULL,
	`rev` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_row_revs_pk` ON `sync_row_revs` (`tbl`,`row_id`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`account_id` text,
	`server_id` text,
	`cursor` integer DEFAULT 0 NOT NULL,
	`bootstrapped` integer DEFAULT false NOT NULL,
	`last_synced_at` text,
	`clock_offset_ms` integer DEFAULT 0 NOT NULL,
	`last_change_ms` integer DEFAULT 0 NOT NULL
);
