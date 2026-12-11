import type { Database } from '../connection'

/**
 * S1 base schema: key/value `meta` for app-level facts (e.g. when the bank was
 * created). Settings (T013) and the task queue (T012) add their own migrations.
 */
export function up(db: Database): void {
  db.exec(`CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT`)
  db.prepare("INSERT INTO meta (key, value) VALUES ('created_at', ?)").run(new Date().toISOString())
}
