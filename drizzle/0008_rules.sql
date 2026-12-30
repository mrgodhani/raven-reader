CREATE TABLE `rules` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`enabled` integer NOT NULL,
	`match` text NOT NULL,
	`action` text NOT NULL,
	`conditions_json` text NOT NULL,
	`feed_ids_json` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `articles` ADD `hidden_by` text;--> statement-breakpoint
CREATE INDEX `articles_unread_counts` ON `articles` (`feed_id`,`is_favourite`,`hidden_by`) WHERE "articles"."is_read" = 0;--> statement-breakpoint
CREATE INDEX `articles_hidden_recent` ON `articles` (`hidden_by`,"published_at" desc,"id" desc,`is_favourite`) WHERE "articles"."hidden_by" is not null;