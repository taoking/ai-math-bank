import type { Database } from '../db'
import {
  TASK_STATUSES,
  type JsonValue,
  type TaskInfo,
  type TaskListQuery,
  type TaskStatus
} from '../../shared/ipc/tasks'

/**
 * SQL access to the `tasks` table (migration 0002). Statements that change a
 * running task are guarded by `status = 'running' AND attempts = ?`, so a run
 * that was cancelled, interrupted or superseded can no longer write.
 */

export const DEFAULT_LIST_LIMIT = 200
export const MAX_LIST_LIMIT = 1000

type Row = Record<string, unknown>

function str(row: Row, key: string): string {
  return String(row[key])
}

function strOrNull(row: Row, key: string): string | null {
  const v = row[key]
  return v === null || v === undefined ? null : String(v)
}

function json(text: string | null): JsonValue | null {
  return text === null ? null : (JSON.parse(text) as JsonValue)
}

function toStatus(value: unknown): TaskStatus {
  const s = String(value)
  if (!(TASK_STATUSES as readonly string[]).includes(s)) throw new Error(`Bad task status ${s}`)
  return s as TaskStatus
}

export function rowToTask(row: Row): TaskInfo {
  return {
    id: Number(row['id']),
    type: str(row, 'type'),
    status: toStatus(row['status']),
    params: json(str(row, 'params')),
    result: json(strOrNull(row, 'result')),
    progress: Number(row['progress']),
    progressMessage: strOrNull(row, 'progress_message'),
    error: strOrNull(row, 'error'),
    attempts: Number(row['attempts']),
    retries: Number(row['retries']),
    maxRetries: Number(row['max_retries']),
    runAfter: strOrNull(row, 'run_after'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    startedAt: strOrNull(row, 'started_at'),
    finishedAt: strOrNull(row, 'finished_at')
  }
}

export class TaskStore {
  constructor(private readonly db: Database) {}

  insert(type: string, params: JsonValue, maxRetries: number, now: string): TaskInfo {
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO tasks (type, status, params, max_retries, created_at, updated_at)
         VALUES (?, 'queued', ?, ?, ?, ?)`
      )
      .run(type, JSON.stringify(params), maxRetries, now, now)
    return this.mustGet(Number(lastInsertRowid))
  }

  get(id: number): TaskInfo | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)
    return row ? rowToTask(row) : null
  }

  mustGet(id: number): TaskInfo {
    const task = this.get(id)
    if (!task) throw new Error(`Task ${id} not found`)
    return task
  }

  list(query: TaskListQuery = {}): TaskInfo[] {
    const where: string[] = []
    const args: (string | number)[] = []
    if (query.status) {
      where.push('status IN (SELECT value FROM json_each(?))')
      args.push(JSON.stringify(query.status))
    }
    if (query.type !== undefined) {
      where.push('type = ?')
      args.push(query.type)
    }
    const limit = Math.min(query.limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT)
    args.push(limit)
    return this.db
      .prepare(
        `SELECT * FROM tasks ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY id DESC LIMIT ?`
      )
      .all(...args)
      .map(rowToTask)
  }

  /** Oldest queued task that may start now, skipping ids in `exclude`. */
  nextRunnable(now: string, exclude: readonly number[]): TaskInfo | null {
    const row = this.db
      .prepare(
        `SELECT * FROM tasks
         WHERE status = 'queued' AND (run_after IS NULL OR run_after <= ?)
           AND id NOT IN (SELECT value FROM json_each(?))
         ORDER BY id LIMIT 1`
      )
      .get(now, JSON.stringify(exclude))
    return row ? rowToTask(row) : null
  }

  /** Earliest `run_after` of a queued task that is still in the future, or null. */
  nextWakeTime(now: string): string | null {
    const row = this.db
      .prepare(
        `SELECT min(run_after) AS t FROM tasks WHERE status = 'queued' AND run_after > ?`
      )
      .get(now)
    return row ? strOrNull(row, 't') : null
  }

  /** queued -> running as attempt `attempt`. False if the row is no longer queued. */
  markRunning(id: number, attempt: number, now: string): boolean {
    const { changes } = this.db
      .prepare(
        `UPDATE tasks SET status = 'running', attempts = ?, progress = 0, progress_message = NULL,
           run_after = NULL, started_at = ?, finished_at = NULL, updated_at = ?
         WHERE id = ? AND status = 'queued'`
      )
      .run(attempt, now, now, id)
    return Number(changes) === 1
  }

  setProgress(id: number, attempt: number, progress: number, message: string | null, now: string): void {
    this.db
      .prepare(
        `UPDATE tasks SET progress = ?, progress_message = ?, updated_at = ?
         WHERE id = ? AND status = 'running' AND attempts = ?`
      )
      .run(progress, message, now, id, attempt)
  }

  /** running -> succeeded. False if this run is no longer current. */
  markSucceeded(id: number, attempt: number, result: string | null, now: string): boolean {
    const { changes } = this.db
      .prepare(
        `UPDATE tasks SET status = 'succeeded', result = ?, error = NULL, progress = 1,
           finished_at = ?, updated_at = ?
         WHERE id = ? AND status = 'running' AND attempts = ?`
      )
      .run(result, now, now, id, attempt)
    return Number(changes) === 1
  }

  /** running -> queued for an automatic retry after `runAfter`. */
  markRetrying(id: number, attempt: number, error: string, runAfter: string, now: string): boolean {
    const { changes } = this.db
      .prepare(
        `UPDATE tasks SET status = 'queued', retries = retries + 1, error = ?, run_after = ?,
           updated_at = ?
         WHERE id = ? AND status = 'running' AND attempts = ?`
      )
      .run(error, runAfter, now, id, attempt)
    return Number(changes) === 1
  }

  /** running -> failed (retries used up or not retryable). */
  markFailed(id: number, attempt: number, error: string, now: string): boolean {
    const { changes } = this.db
      .prepare(
        `UPDATE tasks SET status = 'failed', error = ?, finished_at = ?, updated_at = ?
         WHERE id = ? AND status = 'running' AND attempts = ?`
      )
      .run(error, now, now, id, attempt)
    return Number(changes) === 1
  }

  /** Any of `from` -> cancelled. False if the status changed in the meantime. */
  markCancelled(id: number, from: TaskStatus, now: string): boolean {
    const { changes } = this.db
      .prepare(
        `UPDATE tasks SET status = 'cancelled', run_after = NULL, finished_at = ?, updated_at = ?
         WHERE id = ? AND status = ?`
      )
      .run(now, now, id, from)
    return Number(changes) === 1
  }

  /** failed / cancelled / interrupted -> queued with a fresh retry budget. */
  requeue(id: number, from: TaskStatus, now: string): boolean {
    const { changes } = this.db
      .prepare(
        `UPDATE tasks SET status = 'queued', retries = 0, error = NULL, result = NULL,
           progress = 0, progress_message = NULL, run_after = NULL, finished_at = NULL,
           updated_at = ?
         WHERE id = ? AND status = ?`
      )
      .run(now, id, from)
    return Number(changes) === 1
  }

  /** Every running task -> interrupted (startup after a crash, or app quit). Returns the count. */
  interruptRunning(error: string, now: string): number {
    const { changes } = this.db
      .prepare(
        `UPDATE tasks SET status = 'interrupted', error = ?, finished_at = ?, updated_at = ?
         WHERE status = 'running'`
      )
      .run(error, now, now)
    return Number(changes)
  }
}
