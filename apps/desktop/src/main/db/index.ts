import path from 'node:path'
import { DB_FILE_NAME, ensureDataDir } from '../dataDir'
import { openDatabase, type Database } from './connection'
import { runMigrations, type Migration, type MigrationResult } from './migrate'
import { MIGRATIONS } from './registry'

export { withTransaction, type Database } from './connection'
export { getSchemaVersion, MigrationError } from './migrate'
export { describeStartupError } from './startupError'

export interface AppDatabase {
  db: Database
  /** What this startup applied (empty `applied` on a normal restart). */
  migration: MigrationResult
}

/**
 * Startup entry: create the data dir layout (design §5), open
 * `<dataDir>/bank.sqlite` (WAL, foreign keys) and apply pending migrations.
 * Throws (and closes the connection) if a migration fails.
 */
export function openAppDatabase(
  dataDir: string,
  migrations: readonly Migration[] = MIGRATIONS
): AppDatabase {
  ensureDataDir(dataDir)
  const db = openDatabase(path.join(dataDir, DB_FILE_NAME))
  try {
    return { db, migration: runMigrations(db, migrations) }
  } catch (err) {
    db.close()
    throw err
  }
}
