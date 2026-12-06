CREATE TABLE `articles` (
	`id` text PRIMARY KEY NOT NULL,
	`feed_id` text NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL,
	`published_at` text NOT NULL,
	`summary` text NOT NULL,
	`content_html` text NOT NULL,
	`full_content_html` text,
	`author` text,
	`thumbnail` text,
	`thumbnail_credit` text,
	`media` text,
	`reading_minutes` integer NOT NULL,
	`is_read` integer DEFAULT false NOT NULL,
	`is_favourite` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`feed_id`) REFERENCES `feeds`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `articles_recent` ON `articles` ("published_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX `articles_feed_recent` ON `articles` (`feed_id`,"published_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX `articles_unread_recent` ON `articles` (`is_read`,"published_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX `articles_favourite_recent` ON `articles` ("published_at" desc,"id" desc) WHERE "articles"."is_favourite" = 1;--> statement-breakpoint
CREATE TABLE `feeds` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL,
	`site_url` text NOT NULL,
	`folder_id` text,
	`color` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`icon_url` text,
	`last_error` text,
	`added_at` text,
	`account_id` text,
	FOREIGN KEY (`folder_id`) REFERENCES `folders`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feeds_url_local` ON `feeds` (`url`) WHERE "feeds"."account_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `feeds_url_account` ON `feeds` (`url`,`account_id`) WHERE "feeds"."account_id" is not null;--> statement-breakpoint
CREATE INDEX `feeds_folder` ON `feeds` (`folder_id`);--> statement-breakpoint
CREATE TABLE `folders` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`account_id` text
);
--> statement-breakpoint
CREATE TABLE `meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
