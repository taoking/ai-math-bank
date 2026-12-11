import { DatabaseSync } from 'node:sqlite'

/**
 * Synchronous SQLite connection: Node's built-in `node:sqlite` (Electron 45 ships
 * Node 24), so there is no native module to rebuild for Electron. It also has an
 * online backup API (`backup()` from 'node:sqlite') for S7 (design §12).
 */
export type Database = DatabaseSync

/** How long a statement waits for a lock held by another connection. */
const BUSY_TIMEOUT_MS = 5000

/**
 * Open (or create) a SQLite database file with the app's standard pragmas:
 * WAL journal (file databases), foreign keys on, busy timeout.
 * `:memory:` works for tests.
 */
export function openDatabase(file: string): Database {
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: BUSY_TIMEOUT_MS })
  try {
    if (file !== ':memory:') {
      const row = db.prepare('PRAGMA journal_mode = WAL').get() as
        | { journal_mode?: unknown }
        | undefined
      if (row?.journal_mode !== 'wal') {
        throw new Error(`Could not enable WAL journal mode (got "${String(row?.journal_mode)}")`)
      }
      // Safe with WAL: a crash can lose the last transactions but not corrupt the file.
      db.exec('PRAGMA synchronous = NORMAL')
    }
    db.exec('PRAGMA foreign_keys = ON')
  } catch (err) {
    db.close()
    throw err
  }
  return db
}

/**
 * Run `fn` inside a write transaction (BEGIN IMMEDIATE). Commits on success;
 * rolls back and rethrows on error. Not re-entrant: do not nest.
 */
export function withTransaction<T>(db: Database, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  let result: T
  try {
    result = fn()
    db.exec('COMMIT')
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw err
  }
  return result
}
