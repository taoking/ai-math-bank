import type { Database } from '../connection'

export function up(db: Database): void {
  db.exec(`
    CREATE TABLE assets (
      id           TEXT PRIMARY KEY CHECK (length(id) = 64 AND id NOT GLOB '*[^0-9a-f]*'),
      mime         TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp')),
      size         INTEGER NOT NULL CHECK (size > 0 AND size <= 20971520),
      width        INTEGER NOT NULL CHECK (width > 0),
      height       INTEGER NOT NULL CHECK (height > 0),
      derived_from TEXT REFERENCES assets (id) CHECK (derived_from <> id),
      created_at   TEXT NOT NULL
    ) STRICT;

    CREATE TABLE questions (
      id             INTEGER PRIMARY KEY,
      stem           TEXT NOT NULL CHECK (json_valid(stem)),
      answer         TEXT CHECK (json_valid(answer)),
      analysis       TEXT CHECK (json_valid(analysis)),
      note           TEXT NOT NULL DEFAULT '',
      grades         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(grades)),
      type           TEXT NOT NULL CHECK (type IN ('choice', 'fill', 'solve', 'judge', 'other')),
      difficulty     INTEGER CHECK (difficulty BETWEEN 1 AND 5),
      default_score  REAL CHECK (default_score BETWEEN 0 AND 100 AND default_score * 2 = CAST(default_score * 2 AS INTEGER)),
      source_label   TEXT,
      source_file_id TEXT,
      source_page    INTEGER CHECK (source_page > 0),
      answer_status  TEXT NOT NULL DEFAULT 'none' CHECK (answer_status IN ('none', 'pending', 'confirmed')),
      review_status  TEXT NOT NULL DEFAULT 'accepted' CHECK (review_status IN ('pending', 'accepted', 'rejected')),
      revision       INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL,
      deleted_at     TEXT
    ) STRICT;

    CREATE INDEX questions_active_updated ON questions (updated_at DESC, id DESC) WHERE deleted_at IS NULL;

    CREATE TABLE tags (
      id   INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    ) STRICT;

    CREATE TABLE question_tags (
      question_id INTEGER NOT NULL REFERENCES questions (id),
      tag_id      INTEGER NOT NULL REFERENCES tags (id),
      position    INTEGER NOT NULL CHECK (position >= 0),
      PRIMARY KEY (question_id, tag_id),
      UNIQUE (question_id, position)
    ) STRICT;

    CREATE INDEX question_tags_by_tag ON question_tags (tag_id, question_id);

    CREATE TABLE question_versions (
      id          INTEGER PRIMARY KEY,
      question_id INTEGER NOT NULL REFERENCES questions (id),
      edit_session TEXT,
      reason      TEXT NOT NULL CHECK (reason IN ('edit', 'restore')),
      revision    INTEGER NOT NULL CHECK (revision >= 1),
      snapshot    TEXT NOT NULL CHECK (json_valid(snapshot)),
      created_at  TEXT NOT NULL,
      CHECK ((reason = 'edit' AND edit_session IS NOT NULL) OR (reason = 'restore' AND edit_session IS NULL))
    ) STRICT;

    CREATE UNIQUE INDEX question_versions_by_session ON question_versions (question_id, edit_session)
      WHERE edit_session IS NOT NULL;
    CREATE INDEX question_versions_recent ON question_versions (question_id, id DESC);
  `)
}
