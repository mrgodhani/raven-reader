CREATE TABLE `sync_outbox` (
	`account_id` text NOT NULL,
	`article_id` text NOT NULL,
	`field` text NOT NULL,
	`value` integer NOT NULL,
	`queued_at` text NOT NULL,
	PRIMARY KEY(`account_id`, `article_id`, `field`)
);
--> statement-breakpoint
CREATE INDEX `sync_outbox_account` ON `sync_outbox` (`account_id`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`account_id` text PRIMARY KEY NOT NULL,
	`cursor` text,
	`state_token` text,
	`validators_json` text DEFAULT '{}' NOT NULL,
	`last_sync_at` text,
	`last_error` text,
	`retry_after` text
);
