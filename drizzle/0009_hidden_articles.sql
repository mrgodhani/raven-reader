-- What rules hide moves out of `articles`, where changing it rewrote each article's whole row.
-- Keyed by the article's rowid, like `articles_fts`, so a trigger takes the row with its article.
-- `articles.hidden_by` stays, unused: dropping it rewrites every article, 6 s for a 1 GB library.
CREATE TABLE `hidden_articles` (
	`article_rowid` integer PRIMARY KEY NOT NULL,
	`rule_id` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `hidden_articles_rule` ON `hidden_articles` (`rule_id`);--> statement-breakpoint
INSERT INTO `hidden_articles` (`article_rowid`, `rule_id`)
	SELECT rowid, `hidden_by` FROM `articles` WHERE `hidden_by` IS NOT NULL;--> statement-breakpoint
CREATE TRIGGER `hidden_articles_delete` AFTER DELETE ON `articles` BEGIN
	DELETE FROM `hidden_articles` WHERE `article_rowid` = old.rowid;
END;--> statement-breakpoint
DROP INDEX `articles_hidden_recent`;--> statement-breakpoint
DROP INDEX `articles_unread_counts`;--> statement-breakpoint
CREATE INDEX `articles_unread_counts` ON `articles` (`feed_id`,`is_favourite`) WHERE "articles"."is_read" = 0;
