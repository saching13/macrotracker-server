CREATE TABLE `device_kv` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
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
