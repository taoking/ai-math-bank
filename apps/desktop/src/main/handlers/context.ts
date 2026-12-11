/**
 * Shared services passed to every domain's handler factory. Resolved once at
 * startup in src/main/index.ts. Later tasks add their services here
 * (e.g. T011 the database), one field per domain.
 */
export interface HandlerContext {
  appVersion: string
  platform: string
  /** Absolute data directory path (see src/main/dataDir.ts). */
  dataDir: string
}
