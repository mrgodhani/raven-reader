// Drizzle table definitions. Column names are snake_case in SQL and camelCase here.
// `articles_fts` (full-text search) is not declared: it lives in a hand-written migration.
import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/** `account_id` is null for the Local account, like an absent `accountId` in the renderer. */
export const folders = sqliteTable('folders', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  accountId: text('account_id')
})

export const feeds = sqliteTable(
  'feeds',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    url: text('url').notNull(),
    siteUrl: text('site_url').notNull(),
    folderId: text('folder_id').references(() => folders.id, { onDelete: 'set null' }),
    color: text('color').notNull(),
    kind: text('kind', { enum: ['article', 'podcast', 'video'] }).notNull(),
    status: text('status', { enum: ['ok', 'error', 'paused'] }).notNull(),
    iconUrl: text('icon_url'),
    lastError: text('last_error'),
    addedAt: text('added_at'),
    accountId: text('account_id'),
    /** Waiting to be unsubscribed on its sync service, which still has it. */
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    // Written only by a feed check, never by editing the feed.
    etag: text('etag'),
    lastModified: text('last_modified'),
    lastCheckedAt: text('last_checked_at')
  },
  (t) => [
    // SQLite treats NULLs as distinct, so Local (null) and sync accounts get one index each.
    uniqueIndex('feeds_url_local')
      .on(t.url)
      .where(sql`${t.accountId} is null`),
    uniqueIndex('feeds_url_account')
      .on(t.url, t.accountId)
      .where(sql`${t.accountId} is not null`),
    index('feeds_folder').on(t.folderId)
  ]
)

export const articles = sqliteTable(
  'articles',
  {
    id: text('id').primaryKey(),
    feedId: text('feed_id')
      .notNull()
      .references(() => feeds.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    url: text('url').notNull(),
    /** Normalised UTC ISO string, so ordering is plain string order. */
    publishedAt: text('published_at').notNull(),
    summary: text('summary').notNull(),
    contentHtml: text('content_html').notNull(),
    fullContentHtml: text('full_content_html'),
    author: text('author'),
    thumbnail: text('thumbnail'),
    thumbnailCredit: text('thumbnail_credit'),
    /** ArticleMedia as JSON text. */
    media: text('media'),
    readingMinutes: integer('reading_minutes').notNull(),
    isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
    isFavourite: integer('is_favourite', { mode: 'boolean' }).notNull().default(false)
  },
  (t) => [
    index('articles_recent').on(sql`${t.publishedAt} desc`, sql`${t.id} desc`),
    index('articles_feed_recent').on(t.feedId, sql`${t.publishedAt} desc`, sql`${t.id} desc`),
    index('articles_unread_recent').on(t.isRead, sql`${t.publishedAt} desc`, sql`${t.id} desc`),
    index('articles_favourite_recent')
      .on(sql`${t.publishedAt} desc`, sql`${t.id} desc`)
      .where(sql`${t.isFavourite} = 1`),
    // The unread counts, from the index alone.
    index('articles_unread_counts')
      .on(t.feedId, t.isFavourite)
      .where(sql`${t.isRead} = 0`)
  ]
)

/**
 * The articles a Hide rule matches, each with the oldest enabled rule that does; written only by
 * the rules code. A favourite keeps its row and is shown all the same (`isVisible`). Not
 * `feeds.hidden`, which is a feed waiting to be unsubscribed. Apart from `articles`, because one
 * save can change thousands of these and an article's row holds its body. Keyed by the article's
 * rowid, like `articles_fts`; a trigger in the migration drops the row with its article.
 */
export const hiddenArticles = sqliteTable(
  'hidden_articles',
  {
    articleRowid: integer('article_rowid').primaryKey(),
    ruleId: text('rule_id').notNull()
  },
  (t) => [index('hidden_articles_rule').on(t.ruleId)]
)

// The reader's rules. The shape of the JSON columns belongs to `src/shared/rules.ts`, whose
// `parseRule` reads each row back.
export const rules = sqliteTable('rules', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull(),
  match: text('match').notNull(),
  action: text('action').notNull(),
  conditionsJson: text('conditions_json').notNull(),
  /** Null: every feed. */
  feedIdsJson: text('feed_ids_json'),
  createdAt: text('created_at').notNull()
})

export const meta = sqliteTable('meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull()
})

// The latest catch-up briefing for each account and source: the model's raw text plus the numbered
// item table it cites. Never a key or a prompt. Pruned to the newest 50 by `created_at`.
export const aiDigests = sqliteTable(
  'ai_digests',
  {
    key: text('key').primaryKey(),
    accountId: text('account_id').notNull(),
    text: text('text').notNull(),
    itemsJson: text('items_json').notNull(),
    model: text('model').notNull(),
    provider: text('provider').notNull(),
    language: text('language').notNull(),
    sent: integer('sent').notNull(),
    total: integer('total').notNull(),
    truncated: integer('truncated', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull()
  },
  (t) => [index('ai_digests_created').on(t.createdAt)]
)

// The latest article summary for each article: the model's raw output plus which text it was
// built from. Never a key or a prompt. Removed with its article.
export const aiSummaries = sqliteTable('ai_summaries', {
  articleId: text('article_id')
    .primaryKey()
    .references(() => articles.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  source: text('source').notNull(),
  trimmed: integer('trimmed', { mode: 'boolean' }).notNull().default(false),
  truncated: integer('truncated', { mode: 'boolean' }).notNull().default(false),
  model: text('model').notNull(),
  provider: text('provider').notNull(),
  language: text('language').notNull(),
  createdAt: text('created_at').notNull()
})

// Per-account sync progress: opaque strings, nothing provider-specific. `last_error` is a JSON CodedError.
export const syncState = sqliteTable('sync_state', {
  accountId: text('account_id').primaryKey(),
  cursor: text('cursor'),
  stateToken: text('state_token'),
  validatorsJson: text('validators_json').notNull().default('{}'),
  lastSyncAt: text('last_sync_at'),
  lastError: text('last_error'),
  retryAfter: text('retry_after'),
  /** The service's feeds and folders as last read. Null: never stored, which isn't an empty list. */
  listJson: text('list_json'),
  /** Feeds whose own articles are still to be read. */
  refetchJson: text('refetch_json'),
  /** A folder rename that still has to be checked on the service. */
  checkJson: text('check_json')
})

// Feed and folder changes waiting to be sent, or refused: one row per feed or folder. The shape of
// `edit_json` belongs to `src/shared/sync/edits/types.ts`, which reads it back from known fields.
export const syncEdits = sqliteTable(
  'sync_edits',
  {
    accountId: text('account_id').notNull(),
    id: text('id').notNull(),
    /** The order the reader made them in, which is the order they are sent in. */
    position: integer('position').notNull(),
    editJson: text('edit_json').notNull()
  },
  (t) => [primaryKey({ columns: [t.accountId, t.id] })]
)

// Local changes waiting to be sent, one row per article and field holding the target value. No foreign
// keys: rows are dropped explicitly, and an article id may outlive or precede its rows.
export const syncOutbox = sqliteTable(
  'sync_outbox',
  {
    accountId: text('account_id').notNull(),
    articleId: text('article_id').notNull(),
    field: text('field', { enum: ['read', 'favourite'] }).notNull(),
    value: integer('value', { mode: 'boolean' }).notNull(),
    queuedAt: text('queued_at').notNull()
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.articleId, t.field] }),
    index('sync_outbox_account').on(t.accountId)
  ]
)
