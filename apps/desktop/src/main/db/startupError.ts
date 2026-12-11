import {
  ForeignKeyRestoreError,
  MigrationError,
  MigrationMismatchError,
  NewerSchemaError
} from './migrate'

// SQLite primary result codes (https://sqlite.org/rescode.html).
const SQLITE_BUSY = 5
const SQLITE_LOCKED = 6
const SQLITE_READONLY = 8
const SQLITE_IOERR = 10
const SQLITE_CORRUPT = 11
const SQLITE_FULL = 13
const SQLITE_CANTOPEN = 14
const SQLITE_NOTADB = 26

function errorField(err: unknown, key: string): unknown {
  return typeof err === 'object' && err !== null ? (err as Record<string, unknown>)[key] : undefined
}

/** One-sentence Chinese explanation of a startup failure, for the teacher. */
function explain(err: unknown): string {
  if (err instanceof NewerSchemaError) {
    return '这个题库是用更新版本的 MathBank 创建或升级过的，请先把程序升级到最新版本再打开。'
  }
  if (err instanceof MigrationMismatchError) {
    return '题库的结构版本记录与程序不一致（通常只在开发环境出现）。请联系维护人员。'
  }
  if (err instanceof ForeignKeyRestoreError) {
    return '题库结构已升级，但升级后的数据库设置没能恢复。请重新打开程序；如果仍然出错，请把下面的信息发给维护人员。'
  }
  if (err instanceof MigrationError) {
    return '升级题库结构时出错，本次升级已撤销，原有数据没有改动。请把下面的信息发给维护人员。'
  }
  const fsCode = errorField(err, 'code')
  if (fsCode === 'ENOSPC') return '磁盘空间不足，无法写入题库。请清理磁盘后重新打开。'
  if (fsCode === 'EACCES' || fsCode === 'EPERM' || fsCode === 'EROFS') {
    return '没有权限在数据目录中创建或写入文件。请检查该目录的权限。'
  }
  if (fsCode === 'ENOTDIR' || fsCode === 'EEXIST') {
    return '数据目录的位置被一个同名文件占用，无法创建目录。'
  }
  const sqliteCode = errorField(err, 'errcode')
  if (fsCode === 'ERR_SQLITE_ERROR' && typeof sqliteCode === 'number') {
    switch (sqliteCode & 0xff) {
      case SQLITE_CORRUPT:
      case SQLITE_NOTADB:
        return '题库文件 bank.sqlite 已损坏或不是题库文件。可以用 backups/ 中的备份恢复。'
      case SQLITE_BUSY:
      case SQLITE_LOCKED:
        return '题库文件正被其他程序占用。请关闭其他正在使用它的程序后重试。'
      case SQLITE_FULL:
        return '磁盘空间不足，无法写入题库。请清理磁盘后重新打开。'
      case SQLITE_READONLY:
      case SQLITE_CANTOPEN:
      case SQLITE_IOERR:
        return '无法读写题库文件。请检查数据目录的权限和磁盘状态。'
    }
  }
  return '打开题库时出错。请把下面的信息发给维护人员。'
}

/**
 * Text for the startup error dialog: Chinese explanation, data directory, and
 * the original (English) error for troubleshooting.
 */
export function describeStartupError(err: unknown, dataDir: string): string {
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  return `${explain(err)}\n\n数据目录：${dataDir}\n\n详细信息：${detail}`
}
