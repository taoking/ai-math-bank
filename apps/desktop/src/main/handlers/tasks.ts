import { TASK_STATUSES, type TaskListQuery, type TasksIpc, type TaskStatus } from '../../shared/ipc/tasks'
import { IpcValidationError, type DomainHandlers } from '../ipc/register'
import { MAX_LIST_LIMIT } from '../tasks/store'
import type { HandlerContext } from './context'

function parseId(channel: string, raw: readonly unknown[]): [number] {
  const [id] = raw
  if (raw.length !== 1 || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
    throw new IpcValidationError(`${channel} expects one positive integer task id`)
  }
  return [id]
}

function isStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value)
}

function parseListQuery(raw: readonly unknown[]): [TaskListQuery?] {
  if (raw.length > 1) throw new IpcValidationError('tasks:list expects at most one query object')
  const [q] = raw
  if (q === undefined) return []
  if (typeof q !== 'object' || q === null || Array.isArray(q)) {
    throw new IpcValidationError('tasks:list query must be an object')
  }
  const { status, type, limit, ...rest } = q as Record<string, unknown>
  const unknownKeys = Object.keys(rest)
  if (unknownKeys.length > 0) {
    throw new IpcValidationError(`tasks:list query has unknown keys: ${unknownKeys.join(', ')}`)
  }
  const query: TaskListQuery = {}
  if (status !== undefined) {
    if (!Array.isArray(status) || !status.every(isStatus)) {
      throw new IpcValidationError(`tasks:list status must be an array of ${TASK_STATUSES.join('/')}`)
    }
    query.status = status
  }
  if (type !== undefined) {
    if (typeof type !== 'string' || type === '') {
      throw new IpcValidationError('tasks:list type must be a non-empty string')
    }
    query.type = type
  }
  if (limit !== undefined) {
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT) {
      throw new IpcValidationError(`tasks:list limit must be an integer in [1, ${MAX_LIST_LIMIT}]`)
    }
    query.limit = limit
  }
  return [query]
}

/**
 * Handlers of domain `tasks`. The queue itself (executor, task types) lives in
 * src/main/tasks/; the main process creates, starts and stops it (src/main/index.ts).
 */
export function createTasksHandlers(ctx: HandlerContext): DomainHandlers<keyof TasksIpc> {
  const queue = () => ctx.tasks
  return {
    'tasks:list': {
      parseArgs: parseListQuery,
      handle: (query) => queue().list(query)
    },
    'tasks:get': {
      parseArgs: (raw) => parseId('tasks:get', raw),
      handle: (id) => queue().get(id)
    },
    'tasks:retry': {
      parseArgs: (raw) => parseId('tasks:retry', raw),
      handle: (id) => queue().retry(id)
    },
    'tasks:cancel': {
      parseArgs: (raw) => parseId('tasks:cancel', raw),
      handle: (id) => queue().cancel(id)
    }
  }
}
