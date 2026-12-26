CREATE TABLE `health_records` (
	`account_id` text NOT NULL,
	`kind` text NOT NULL,
	`row_id` text NOT NULL,
	`fingerprint` text,
	`at` text NOT NULL,
	PRIMARY KEY(`account_id`, `kind`, `row_id`)
);
