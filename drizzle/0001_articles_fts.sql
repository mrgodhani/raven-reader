-- Full-text search over title and summary. External content: the index holds no copy of the text,
-- so the article bodies are never indexed and the table stays small. Trigram matches any part of
-- a word; remove_diacritics folds accents (SQLite 3.45+).
CREATE VIRTUAL TABLE `articles_fts` USING fts5(
	title,
	summary,
	content = 'articles',
	content_rowid = 'rowid',
	tokenize = 'trigram remove_diacritics 1'
);--> statement-breakpoint
CREATE TRIGGER `articles_fts_insert` AFTER INSERT ON `articles` BEGIN
	INSERT INTO `articles_fts`(rowid, title, summary) VALUES (new.rowid, new.title, new.summary);
END;--> statement-breakpoint
CREATE TRIGGER `articles_fts_delete` AFTER DELETE ON `articles` BEGIN
	INSERT INTO `articles_fts`(`articles_fts`, rowid, title, summary)
	VALUES ('delete', old.rowid, old.title, old.summary);
END;--> statement-breakpoint
CREATE TRIGGER `articles_fts_update` AFTER UPDATE OF title, summary ON `articles` BEGIN
	INSERT INTO `articles_fts`(`articles_fts`, rowid, title, summary)
	VALUES ('delete', old.rowid, old.title, old.summary);
	INSERT INTO `articles_fts`(rowid, title, summary) VALUES (new.rowid, new.title, new.summary);
END;
