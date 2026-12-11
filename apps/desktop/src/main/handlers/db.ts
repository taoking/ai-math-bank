import fs from 'node:fs'
import path from 'node:path'
import type { DbIpc, DbStatus } from '../../shared/ipc/db'
import { DB_FILE_NAME } from '../dataDir'
import { getSchemaVersion } from '../db'
import { noArgs, type DomainHandlers } from '../ipc/register'
import type { HandlerContext } from './context'

function fileSize(file: string): number {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

/** Handlers of domain `db`. */
export function createDbHandlers(ctx: HandlerContext): DomainHandlers<keyof DbIpc> {
  return {
    'db:status': {
      parseArgs: noArgs,
      handle: (): DbStatus => {
        const dbFile = path.join(ctx.dataDir, DB_FILE_NAME)
        return {
          schemaVersion: getSchemaVersion(ctx.db),
          dataDir: ctx.dataDir,
          dbFile,
          dbSizeBytes: fileSize(dbFile) + fileSize(`${dbFile}-wal`)
        }
      }
    }
  }
}
