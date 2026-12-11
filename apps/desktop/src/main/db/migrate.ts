import { withTransaction, type Database } from './connection'

/**
 * One schema migration. `up` runs inside a transaction together with its
 * bookkeeping row, so a migration is applied completely or not at all.
 * Never change `PRAGMA foreign_keys` or `journal_mode` inside `up` (no effect
 * or an error inside a transaction); set `disableForeignKeys` instead.
 */
export interface Migration {
  /** Positive integer, unique. Applied in ascending order. */
  version: number
  /** Short identifier, e.g. "init" or "tasks". Checked against the database record. */
  name: string
  up: (db: Database) => void
  /**
   * Run with foreign key enforcement off. Required when the migration rebuilds
   * a table that other tables reference (create new -> copy -> DROP old ->
   * rename): with enforcement on, DROP TABLE fires ON DELETE CASCADE and
   * silently deletes child rows. `PRAGMA foreign_key_check` still runs before
   * commit, and enforcement is switched back on afterwards (also on failure).
   */
  disableForeignKeys?: boolean
}

export interface MigrationResult {
  /** Versions applied by this run, ascending (empty if already up to date). */
  applied: number[]
  /** Highest applied version after the run (0 for an empty database). */
  schemaVersion: number
}

/** A migration failed; its transaction was rolled back. Earlier ones stay applied. */
export class MigrationError extends Error {
  override name = 'MigrationError'
  readonly version: number
  readonly migrationName: string

  /** Set when switching foreign keys back on also failed after the rollback. */
  readonly restoreError: unknown

  constructor(version: number, migrationName: string, cause: unknown, restoreError?: unknown) {
    super(
      `Migration ${version} (${migrationName}) failed and was rolled back: ${errorMessage(cause)}` +
        (restoreError === undefined
          ? ''
          : `; switching foreign keys back on also failed: ${errorMessage(restoreError)}`),
      { cause }
    )
    this.version = version
    this.migrationName = migrationName
    this.restoreError = restoreError
  }
}

/**
 * A `disableForeignKeys` migration was committed, but foreign key enforcement
 * could not be switched back on afterwards. The schema change is applied; the
 * connection must not be used (startup fails).
 */
export class ForeignKeyRestoreError extends Error {
  override name = 'ForeignKeyRestoreError'
  readonly version: number
  readonly migrationName: string

  constructor(version: number, migrationName: string, cause: unknown) {
    super(
      `Migration ${version} (${migrationName}) was applied, but foreign keys could not be ` +
        `switched back on: ${errorMessage(cause)}`,
      { cause }
    )
    this.version = version
    this.migrationName = migrationName
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The database has migration versions this app does not know (newer app wrote it). */
export class NewerSchemaError extends Error {
  override name = 'NewerSchemaError'
  readonly unknownVersions: number[]

  constructor(unknownVersions: number[]) {
    super(
      `Database has migrations this app does not know (${unknownVersions.join(', ')}); ` +
        'it was probably written by a newer MathBank version'
    )
    this.unknownVersions = unknownVersions
  }
}

/**
 * A recorded migration has the same version but a different name than the
 * app's migration file (typically two branches used the same number and a dev
 * database ran the other one).
 */
export class MigrationMismatchError extends Error {
  override name = 'MigrationMismatchError'

  constructor(version: number, recorded: string, expected: string) {
    super(
      `Migration ${version} is recorded as "${recorded}" but this app has "${expected}". ` +
        'Use a different version number, or delete the development data directory (data-dev).'
    )
  }
}

/** Bookkeeping table, created by the migrator itself (not by a migration). */
export const MIGRATIONS_TABLE = 'schema_migrations'

/** Check versions are positive integers and unique; return them sorted ascending. */
export function sortMigrations(migrations: readonly Migration[]): Migration[] {
  const seen = new Map<number, string>()
  for (const m of migrations) {
    if (!Number.isInteger(m.version) || m.version <= 0) {
      throw new Error(`Invalid migration version ${m.version} (${m.name})`)
    }
    const other = seen.get(m.version)
    if (other !== undefined) {
      throw new Error(`Duplicate migration version ${m.version}: "${other}" and "${m.name}"`)
    }
    seen.set(m.version, m.name)
  }
  return [...migrations].sort((a, b) => a.version - b.version)
}

function migrationsTableExists(db: Database): boolean {
  return (
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(MIGRATIONS_TABLE) !== undefined
  )
}

/** Recorded migrations: version -> name (empty if the table does not exist yet). */
export function appliedMigrations(db: Database): Map<number, string> {
  if (!migrationsTableExists(db)) return new Map()
  return new Map(
    db
      .prepare(`SELECT version, name FROM ${MIGRATIONS_TABLE} ORDER BY version`)
      .all()
      .map((row) => [Number(row['version']), String(row['name'])] as const)
  )
}

/** Versions already recorded in the database, ascending. */
export function appliedVersions(db: Database): number[] {
  return [...appliedMigrations(db).keys()]
}

/** Highest applied version, 0 if none. */
export function getSchemaVersion(db: Database): number {
  return Math.max(0, ...appliedVersions(db))
}

function setForeignKeys(db: Database, on: boolean): void {
  db.exec(`PRAGMA foreign_keys = ${on ? 'ON' : 'OFF'}`)
  const row = db.prepare('PRAGMA foreign_keys').get()
  if (Number(row?.['foreign_keys']) !== (on ? 1 : 0)) {
    throw new Error(`Could not switch foreign keys ${on ? 'on' : 'off'}`)
  }
}

/**
 * Apply one migration in its own transaction. Returns false if another
 * connection recorded it in the meantime (checked inside the transaction).
 */
function applyOne(db: Database, m: Migration): boolean {
  const recordedName = db.prepare(`SELECT name FROM ${MIGRATIONS_TABLE} WHERE version = ?`)
  const record = db.prepare(
    `INSERT INTO ${MIGRATIONS_TABLE} (version, name, applied_at) VALUES (?, ?, ?)`
  )
  const run = (): boolean =>
    withTransaction(db, () => {
      const existing = recordedName.get(m.version)
      if (existing !== undefined) {
        const name = String(existing['name'])
        if (name !== m.name) throw new MigrationMismatchError(m.version, name, m.name)
        return false
      }
      m.up(db)
      const violations = db.prepare('PRAGMA foreign_key_check').all()
      if (violations.length > 0) {
        throw new Error(`foreign key check failed (${violations.length} violation(s))`)
      }
      record.run(m.version, m.name, new Date().toISOString())
      return true
    })
  if (!m.disableForeignKeys) return run()

  setForeignKeys(db, false)
  let ran: boolean
  try {
    ran = run()
  } catch (err) {
    // Switch enforcement back on, but never let a failure there hide `err`.
    try {
      setForeignKeys(db, true)
    } catch (restoreErr) {
      if (err instanceof MigrationMismatchError) throw err
      throw new MigrationError(m.version, m.name, err, restoreErr)
    }
    throw err
  }
  try {
    setForeignKeys(db, true)
  } catch (restoreErr) {
    // Committed (or already recorded): not a rollback, so not a MigrationError.
    throw new ForeignKeyRestoreError(m.version, m.name, restoreErr)
  }
  return ran
}

/**
 * Apply every migration not yet recorded in `schema_migrations`, in ascending
 * order, each in its own transaction. Throws `MigrationError` on the first
 * failure (that migration is rolled back, later ones are not attempted).
 * Throws `NewerSchemaError` if the database has versions this app does not
 * know, and `MigrationMismatchError` if a recorded version has another name.
 */
export function runMigrations(db: Database, migrations: readonly Migration[]): MigrationResult {
  const sorted = sortMigrations(migrations)
  db.exec(`CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
    version    INTEGER PRIMARY KEY,
    name       TEXT    NOT NULL,
    applied_at TEXT    NOT NULL
  ) STRICT`)

  const done = appliedMigrations(db)
  const known = new Set(sorted.map((m) => m.version))
  const unknown = [...done.keys()].filter((v) => !known.has(v))
  if (unknown.length > 0) throw new NewerSchemaError(unknown)
  for (const m of sorted) {
    const name = done.get(m.version)
    if (name !== undefined && name !== m.name) {
      throw new MigrationMismatchError(m.version, name, m.name)
    }
  }

  const applied: number[] = []
  for (const m of sorted) {
    if (done.has(m.version)) continue
    let ran: boolean
    try {
      ran = applyOne(db, m)
    } catch (err) {
      if (
        err instanceof MigrationMismatchError ||
        err instanceof MigrationError ||
        err instanceof ForeignKeyRestoreError
      ) {
        throw err
      }
      throw new MigrationError(m.version, m.name, err)
    }
    if (ran) applied.push(m.version)
  }
  return { applied, schemaVersion: getSchemaVersion(db) }
}
