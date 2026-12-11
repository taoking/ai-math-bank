import type { Database } from '../db'

/**
 * Shared services passed to every domain's handler factory. Resolved once at
 * startup in src/main/index.ts. Later tasks add their services here
 * (one field per domain) or build domain-only services in their handler file.
 */
export interface HandlerContext {
  appVersion: string
  platform: string
  /** Absolute data directory path (see src/main/dataDir.ts); created at startup. */
  dataDir: string
  /**
   * Open connection to `<dataDir>/bank.sqlite`, already migrated (see src/main/db).
   * Synchronous API (`node:sqlite`); use `withTransaction` from '../db' for writes
   * that must be atomic.
   */
  db: Database
}
