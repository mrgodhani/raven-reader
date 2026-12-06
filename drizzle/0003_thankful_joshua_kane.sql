CREATE TABLE `ai_digests` (
	`key` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`text` text NOT NULL,
	`items_json` text NOT NULL,
	`model` text NOT NULL,
	`provider` text NOT NULL,
	`language` text NOT NULL,
	`sent` integer NOT NULL,
	`total` integer NOT NULL,
	`truncated` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_digests_created` ON `ai_digests` (`created_at`);