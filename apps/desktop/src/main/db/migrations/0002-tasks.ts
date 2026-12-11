import type { Database } from '../connection'

/**
 * Persistent task queue (design §5, T012). One row per task; see
 * src/main/tasks/ for the executor and src/shared/ipc/tasks.ts for field meanings.
 * Times are ISO-8601 UTC strings (`Date#toISOString`), so they compare as text.
 */
export function up(db: Database): void {
  db.exec(`
    CREATE TABLE tasks (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      type             TEXT    NOT NULL,
      status           TEXT    NOT NULL CHECK (status IN
                         ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'interrupted')),
      params           TEXT    NOT NULL CHECK (json_valid(params)),
      result           TEXT             CHECK (result IS NULL OR json_valid(result)),
      progress         REAL    NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 1),
      progress_message TEXT,
      error            TEXT,
      attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      retries          INTEGER NOT NULL DEFAULT 0 CHECK (retries >= 0),
      max_retries      INTEGER NOT NULL CHECK (max_retries >= 0),
      run_after        TEXT,
      created_at       TEXT    NOT NULL,
      updated_at       TEXT    NOT NULL,
      started_at       TEXT,
      finished_at      TEXT
    ) STRICT;

    -- Picking the next runnable task: status = 'queued' ordered by id.
    CREATE INDEX tasks_status_id ON tasks (status, id);
  `)
}
