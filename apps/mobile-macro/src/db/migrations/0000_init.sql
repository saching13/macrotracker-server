CREATE TABLE `app_meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `body_metric_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`local_date` text NOT NULL,
	`metric` text NOT NULL,
	`value` real NOT NULL,
	`source` text NOT NULL,
	`health_uuid` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `body_metric_entries_metric_idx` ON `body_metric_entries` (`metric`,`local_date`);--> statement-breakpoint
CREATE TABLE `food_servings` (
	`id` text PRIMARY KEY NOT NULL,
	`food_id` text NOT NULL,
	`label` text NOT NULL,
	`base_amount` real NOT NULL,
	`sort_order` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `food_servings_food_idx` ON `food_servings` (`food_id`);--> statement-breakpoint
CREATE TABLE `foods` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`brand` text,
	`barcode` text,
	`serving_qty` real NOT NULL,
	`serving_unit` text NOT NULL,
	`kcal_per_serving` real NOT NULL,
	`protein_g` real NOT NULL,
	`carb_g` real NOT NULL,
	`fat_g` real NOT NULL,
	`fiber_g` real,
	`saturated_fat_g` real,
	`trans_fat_g` real,
	`cholesterol_mg` real,
	`sodium_mg` real,
	`sugar_g` real,
	`nutrients` text,
	`source` text NOT NULL,
	`is_favorite` integer NOT NULL,
	`archived` integer
);
--> statement-breakpoint
CREATE INDEX `foods_barcode_idx` ON `foods` (`barcode`);--> statement-breakpoint
CREATE TABLE `goals` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_type` text NOT NULL,
	`start_date` text NOT NULL,
	`start_weight_kg` real,
	`target_weight_kg` real,
	`rate_value` real NOT NULL,
	`rate_unit` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`ended_at` text
);
--> statement-breakpoint
CREATE TABLE `log_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`local_date` text NOT NULL,
	`meal` text NOT NULL,
	`food_id` text,
	`recipe_id` text,
	`quantity` real NOT NULL,
	`kcal` real NOT NULL,
	`protein_g` real NOT NULL,
	`carb_g` real NOT NULL,
	`fat_g` real NOT NULL,
	`health_uuid` text,
	`created_at` text NOT NULL,
	`logged_time` text,
	`serving_label` text,
	`serving_amount` real
);
--> statement-breakpoint
CREATE INDEX `log_entries_date_idx` ON `log_entries` (`local_date`);--> statement-breakpoint
CREATE INDEX `log_entries_food_idx` ON `log_entries` (`food_id`);--> statement-breakpoint
CREATE TABLE `prefs` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `programs` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_type` text NOT NULL,
	`rate_value` real NOT NULL,
	`rate_unit` text NOT NULL,
	`diet_style` text NOT NULL,
	`protein_policy` text NOT NULL,
	`custom_protein_pct` integer,
	`custom_carb_pct` integer,
	`custom_fat_pct` integer,
	`program_style` text NOT NULL,
	`macro_style` text,
	`protein_level` text NOT NULL,
	`day_plan` text,
	`calorie_floor` text NOT NULL,
	`training` text NOT NULL,
	`goal_id` text,
	`started_at` text NOT NULL,
	`active` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `recipe_items` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`food_id` text NOT NULL,
	`quantity` real NOT NULL
);
--> statement-breakpoint
CREATE INDEX `recipe_items_recipe_idx` ON `recipe_items` (`recipe_id`);--> statement-breakpoint
CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`total_kcal` real NOT NULL,
	`total_protein_g` real NOT NULL,
	`total_carb_g` real NOT NULL,
	`total_fat_g` real NOT NULL,
	`created_at` text NOT NULL,
	`servings` real NOT NULL,
	`total_weight_g` real,
	`archived` integer
);
--> statement-breakpoint
CREATE TABLE `reference_foods` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`brand` text,
	`barcode` text,
	`serving_qty` real NOT NULL,
	`serving_unit` text NOT NULL,
	`kcal_per_serving` real NOT NULL,
	`protein_g` real NOT NULL,
	`carb_g` real NOT NULL,
	`fat_g` real NOT NULL,
	`fiber_g` real,
	`saturated_fat_g` real,
	`trans_fat_g` real,
	`cholesterol_mg` real,
	`sodium_mg` real,
	`sugar_g` real,
	`nutrients` text,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reference_stars` (
	`food_id` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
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
	`rev` integer NOT NULL,
	`changed_at` text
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
--> statement-breakpoint
CREATE TABLE `targets` (
	`id` text PRIMARY KEY NOT NULL,
	`effective_date` text NOT NULL,
	`kcal` real NOT NULL,
	`protein_g` real NOT NULL,
	`carb_g` real NOT NULL,
	`fat_g` real NOT NULL,
	`expenditure_estimate` real NOT NULL,
	`generated_at` text NOT NULL,
	`reason` text NOT NULL,
	`weekday` integer
);
--> statement-breakpoint
CREATE INDEX `targets_date_idx` ON `targets` (`effective_date`);--> statement-breakpoint
CREATE TABLE `user_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`sex` text NOT NULL,
	`birth_date` text NOT NULL,
	`height_cm` real NOT NULL,
	`activity_seed` text NOT NULL,
	`unit_mass` text NOT NULL,
	`unit_energy` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `weight_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`local_date` text NOT NULL,
	`weight_kg` real NOT NULL,
	`source` text NOT NULL,
	`health_uuid` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `weight_entries_date_idx` ON `weight_entries` (`local_date`);