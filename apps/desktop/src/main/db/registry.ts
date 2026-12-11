/// <reference types="vite/types/importMeta.d.ts" />
import type { Database } from './connection'
import { sortMigrations, type Migration } from './migrate'

/** What a migration file under ./migrations/ must export. */
export interface MigrationModule {
  up: (db: Database) => void
  /** `export const disableForeignKeys = true` when rebuilding a referenced table. */
  disableForeignKeys?: boolean
}

const FILE_PATTERN = /(?:^|\/)(\d{4})-([a-z0-9][a-z0-9-]*)\.ts$/

/**
 * Turn `{ './migrations/0002-tasks.ts': { up } }` into sorted Migration objects.
 * Version and name come from the file name `NNNN-name.ts`.
 */
export function migrationsFromModules(modules: Record<string, MigrationModule>): Migration[] {
  return sortMigrations(
    Object.entries(modules).map(([file, mod]) => {
      const match = FILE_PATTERN.exec(file)
      if (!match) throw new Error(`Migration file name must be NNNN-name.ts: ${file}`)
      if (typeof mod.up !== 'function') throw new Error(`Migration ${file} must export up(db)`)
      if (mod.disableForeignKeys !== undefined && typeof mod.disableForeignKeys !== 'boolean') {
        throw new Error(`Migration ${file}: disableForeignKeys must be a boolean`)
      }
      return {
        version: Number(match[1]),
        name: String(match[2]),
        up: mod.up,
        disableForeignKeys: mod.disableForeignKeys === true
      }
    })
  )
}

/**
 * All app migrations, collected at build time from ./migrations/*.ts.
 * To add one, create the next `NNNN-name.ts` there exporting `up(db)`;
 * no other file changes.
 */
export const MIGRATIONS: readonly Migration[] = migrationsFromModules(
  import.meta.glob<MigrationModule>('./migrations/*.ts', { eager: true })
)
