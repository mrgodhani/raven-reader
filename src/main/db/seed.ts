// Writes a whole LibraryState into an empty database: the contract tests' fixtures, the
// performance fixture and, later, the dev-only sample profile.
import { compileRules } from '../../shared/rules'
import type { LibraryState } from '../../shared/types'
import { articleToRow } from './articles'
import { chunks, feedToRow, folderToRow } from './library'
import type { Db } from './index'
import { writeRule } from './ruleRows'
import { articles, feeds, folders } from './schema'

/** Inserts a whole library. Call inside a transaction (or use `seedLibrary`). */
export function insertLibrary(
  tx: Pick<Db, 'select' | 'insert' | 'update'>,
  state: LibraryState
): void {
  for (const part of chunks(state.folders.map(folderToRow), 500))
    tx.insert(folders).values(part).run()
  for (const part of chunks(state.feeds.map(feedToRow), 500)) tx.insert(feeds).values(part).run()
  for (const rule of state.rules ?? []) writeRule(tx, rule)
  const { hiddenBy } = compileRules(state.rules ?? [])
  // 16 columns per row: 500 rows stays well under SQLite's bound-value limit.
  const rows = state.articles.map((a) =>
    articleToRow(a, {
      read: state.states[a.id]?.read,
      favourite: state.states[a.id]?.favourite,
      hiddenBy: hiddenBy(a)
    })
  )
  for (const part of chunks(rows, 500)) tx.insert(articles).values(part).run()
}

export function seedLibrary(db: Db, state: LibraryState): void {
  db.transaction((tx) => insertLibrary(tx, state))
}
