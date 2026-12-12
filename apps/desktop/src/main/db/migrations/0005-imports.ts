import type { Database } from '../connection'

export function up(db: Database): void {
  db.exec(`
    CREATE TABLE import_batches (
      id         INTEGER PRIMARY KEY,
      created_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE import_sources (
      id             TEXT PRIMARY KEY,
      batch_id       INTEGER NOT NULL REFERENCES import_batches (id),
      position       INTEGER NOT NULL CHECK (position >= 0),
      name           TEXT NOT NULL,
      format         TEXT NOT NULL CHECK (format IN ('doc', 'docx')),
      sha256         TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
      pages          INTEGER NOT NULL CHECK (pages >= 1),
      equation_count INTEGER NOT NULL CHECK (equation_count >= 0),
      wmf_cleaned    INTEGER NOT NULL CHECK (wmf_cleaned >= 0),
      wmf_skipped    INTEGER NOT NULL CHECK (wmf_skipped >= 0),
      warnings       TEXT NOT NULL CHECK (json_valid(warnings) AND json_type(warnings) = 'array'),
      UNIQUE (batch_id, id),
      UNIQUE (batch_id, position)
    ) STRICT;

    CREATE INDEX import_sources_by_hash ON import_sources (sha256, batch_id, position);

    CREATE TABLE import_segments (
      batch_id        INTEGER NOT NULL,
      file_id         TEXT NOT NULL,
      segment_key     TEXT NOT NULL CHECK (length(segment_key) > 0),
      input_digest    TEXT NOT NULL CHECK (length(input_digest) = 64 AND input_digest NOT GLOB '*[^0-9a-f]*'),
      first_paragraph INTEGER NOT NULL CHECK (first_paragraph >= 1),
      last_paragraph  INTEGER NOT NULL CHECK (last_paragraph >= first_paragraph),
      status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'failed', 'succeeded')),
      result_ref      TEXT CHECK (length(result_ref) > 0),
      error           TEXT,
      updated_at      TEXT NOT NULL,
      PRIMARY KEY (batch_id, file_id, segment_key),
      FOREIGN KEY (batch_id, file_id) REFERENCES import_sources (batch_id, id),
      CHECK ((status = 'succeeded') = (result_ref IS NOT NULL)),
      CHECK ((status = 'failed') = (error IS NOT NULL))
    ) STRICT;

    CREATE INDEX import_segments_by_paragraph ON import_segments (batch_id, file_id, first_paragraph);

    CREATE TABLE import_requests (
      batch_id            INTEGER NOT NULL,
      file_id             TEXT NOT NULL,
      stage               TEXT NOT NULL CHECK (length(stage) > 0),
      unit_key            TEXT NOT NULL CHECK (length(unit_key) > 0),
      input_digest        TEXT NOT NULL CHECK (length(input_digest) = 64 AND input_digest NOT GLOB '*[^0-9a-f]*'),
      status              TEXT NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'sent', 'unknown', 'failed', 'succeeded')),
      attempt             INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
      provider_request_id TEXT,
      result_ref          TEXT CHECK (length(result_ref) > 0),
      error               TEXT,
      updated_at          TEXT NOT NULL,
      PRIMARY KEY (batch_id, file_id, stage, unit_key, input_digest),
      FOREIGN KEY (batch_id, file_id) REFERENCES import_sources (batch_id, id),
      CHECK ((status = 'succeeded') = (result_ref IS NOT NULL)),
      CHECK ((status IN ('failed', 'unknown')) = (error IS NOT NULL))
    ) STRICT;

    CREATE TABLE import_review_questions (
      question_id  INTEGER PRIMARY KEY REFERENCES questions (id),
      batch_id     INTEGER NOT NULL,
      file_id      TEXT NOT NULL,
      segment_key  TEXT NOT NULL,
      position     INTEGER NOT NULL CHECK (position >= 0),
      result_index INTEGER CHECK (result_index >= 0),
      metadata     TEXT NOT NULL CHECK (json_valid(metadata) AND json_type(metadata) = 'object'),
      FOREIGN KEY (batch_id, file_id, segment_key) REFERENCES import_segments (batch_id, file_id, segment_key),
      UNIQUE (batch_id, file_id, segment_key, result_index)
    ) STRICT;

    CREATE INDEX import_review_by_file ON import_review_questions (file_id, segment_key, position);

    DROP INDEX questions_active_updated;
    CREATE INDEX questions_active_updated ON questions (updated_at DESC, id DESC)
      WHERE deleted_at IS NULL AND review_status = 'accepted';
  `)
}
