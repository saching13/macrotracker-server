CREATE TABLE `fit_gyms` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`bars` text NOT NULL,
	`plates` text NOT NULL,
	`dumbbells` text NOT NULL,
	`kettlebells` text NOT NULL,
	`machines` text NOT NULL,
	`notes` text
);
--> statement-breakpoint
ALTER TABLE `fit_settings` ADD `active_gym_id` text;--> statement-breakpoint
ALTER TABLE `fit_workouts` ADD `gym_id` text;--> statement-breakpoint
-- Builds before this one skipped fit_gyms rows on pull (and the gym_id / active_gym_id columns) while
-- moving the cursor past them: pull everything again once, so gyms made on the web reach this phone.
UPDATE `sync_state` SET `cursor` = 0;
