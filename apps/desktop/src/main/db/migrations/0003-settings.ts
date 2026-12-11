import type { Database } from '../connection'

/**
 * Settings (T013): key/value store for non-sensitive settings (JSON values) and
 * the model call log (design §6.2). API keys are never stored here.
 */
export function up(db: Database): void {
  db.exec(`
    CREATE TABLE settings (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE llm_calls (
      id                INTEGER PRIMARY KEY,
      started_at        TEXT    NOT NULL,
      purpose           TEXT    NOT NULL,
      kind              TEXT    NOT NULL CHECK (kind IN ('text', 'vision')),
      service           TEXT    NOT NULL,
      model             TEXT    NOT NULL,
      response_model    TEXT,
      duration_ms       INTEGER NOT NULL,
      prompt_tokens     INTEGER,
      completion_tokens INTEGER,
      total_tokens      INTEGER,
      status            TEXT    NOT NULL CHECK (status IN ('ok', 'error')),
      error_kind        TEXT,
      http_status       INTEGER,
      attempts          INTEGER NOT NULL,
      message           TEXT
    ) STRICT;

    CREATE INDEX llm_calls_started_at ON llm_calls (started_at);
  `)
}
