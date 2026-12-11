import type { Database } from '../db'

/**
 * Key/value store for non-sensitive settings: table `settings` (migration 0003),
 * values as JSON. Never put API keys here (see ../secrets/keyStore.ts).
 */
export class SettingsStore {
  constructor(private readonly db: Database) {}

  /** Parsed JSON value, or undefined if missing or unparsable. */
  get(key: string): unknown {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    if (!row) return undefined
    try {
      return JSON.parse(row.value) as unknown
    } catch {
      return undefined
    }
  }

  set(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), new Date().toISOString())
  }

  delete(key: string): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(key)
  }
}

/** Setting keys (one place, so later tasks see what exists). */
export const SETTING_KEYS = {
  llmConfig: 'llm.config',
  llmLastTest: 'llm.lastTest',
  theme: 'appearance.theme',
  pdfEngine: 'pdf.defaultEngine',
  toolPath: (id: string) => `tools.${id}.path`,
  toolCheck: (id: string) => `tools.${id}.lastCheck`
} as const
