CREATE TABLE `ai_summaries` (
	`article_id` text PRIMARY KEY NOT NULL,
	`text` text NOT NULL,
	`source` text NOT NULL,
	`trimmed` integer DEFAULT false NOT NULL,
	`truncated` integer DEFAULT false NOT NULL,
	`model` text NOT NULL,
	`provider` text NOT NULL,
	`language` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`article_id`) REFERENCES `articles`(`id`) ON UPDATE no action ON DELETE cascade
);
