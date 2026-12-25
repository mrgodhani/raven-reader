CREATE TABLE `sync_edits` (
	`account_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`edit_json` text NOT NULL,
	PRIMARY KEY(`account_id`, `id`)
);
--> statement-breakpoint
ALTER TABLE `feeds` ADD `hidden` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sync_state` ADD `list_json` text;--> statement-breakpoint
ALTER TABLE `sync_state` ADD `refetch_json` text;--> statement-breakpoint
ALTER TABLE `sync_state` ADD `check_json` text;