import { defineChannels } from './define'

/** Domain `db`: database and data directory. */

export interface DbStatus {
  /** Highest applied migration version (0 = empty database). */
  schemaVersion: number
  /** Absolute data directory path. */
  dataDir: string
  /** Absolute path of bank.sqlite. */
  dbFile: string
  /** Size of bank.sqlite plus its WAL file, in bytes. */
  dbSizeBytes: number
}

export interface DbIpc {
  'db:status': { args: []; result: DbStatus }
}

export const DB_CHANNELS = defineChannels<DbIpc>()(['db:status'])
