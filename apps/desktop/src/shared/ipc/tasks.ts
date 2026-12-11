import { defineChannels } from './define'

/**
 * Domain `tasks`: persistent background task queue (design §5).
 *
 * Long jobs (import/recognition, AI completion, export, backup) run as tasks in
 * the main process. The renderer only observes and controls them: list/get,
 * retry, cancel. Tasks are enqueued by other main-process domains (e.g. an
 * `import:*` command), never directly by type from the renderer.
 *
 * Progress is delivered by polling `tasks:list` / `tasks:get` (cheap SQLite
 * reads); there is no push event.
 */

export const TASK_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'interrupted'
] as const

/**
 * - queued: waiting to run (possibly until `runAfter`, after a failed attempt)
 * - running: being executed now
 * - succeeded / failed / cancelled: finished
 * - interrupted: was running when the app quit or crashed; not re-run
 *   automatically, use `tasks:retry`
 */
export type TaskStatus = (typeof TASK_STATUSES)[number]

/** Statuses `tasks:retry` accepts. */
export const RETRYABLE_STATUSES: readonly TaskStatus[] = ['failed', 'cancelled', 'interrupted']
/** Statuses `tasks:cancel` accepts. */
export const CANCELLABLE_STATUSES: readonly TaskStatus[] = ['queued', 'running', 'interrupted']

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

export interface TaskInfo {
  id: number
  /** Registered task type, e.g. "demo:sleep" (later "import:docx" ...). */
  type: string
  status: TaskStatus
  /** Parameters given at enqueue time (JSON; never contains secrets). */
  params: JsonValue
  /** Result of a succeeded task, else null. */
  result: JsonValue | null
  /** 0..1 */
  progress: number
  /** Short human-readable progress text from the task, e.g. "第 3/12 页". */
  progressMessage: string | null
  /** Last error message (failed, interrupted, or the attempt before a retry). */
  error: string | null
  /** Runs started in total (including retries). */
  attempts: number
  /** Automatic retries used since the task was (re)queued. */
  retries: number
  /** Automatic retry limit after a failed run (default 2). */
  maxRetries: number
  /** ISO time before which a queued task will not start (retry backoff), else null. */
  runAfter: string | null
  createdAt: string
  updatedAt: string
  /** Start of the latest run. */
  startedAt: string | null
  finishedAt: string | null
}

export interface TaskListQuery {
  /** Only these statuses (default: all). */
  status?: TaskStatus[]
  /** Only this task type. */
  type?: string
  /** Max rows, newest first (default 200, at most 1000). */
  limit?: number
}

export interface TasksIpc {
  /** Newest first. */
  'tasks:list': { args: [query?: TaskListQuery]; result: TaskInfo[] }
  /** null if there is no such task. */
  'tasks:get': { args: [id: number]; result: TaskInfo | null }
  /**
   * Queue a failed / cancelled / interrupted task again (fresh retry budget).
   * Rejects for other statuses or unknown ids.
   */
  'tasks:retry': { args: [id: number]; result: TaskInfo }
  /**
   * Cancel a queued / running / interrupted task. A running task is told to
   * stop (AbortSignal); its status becomes "cancelled" at once.
   */
  'tasks:cancel': { args: [id: number]; result: TaskInfo }
}

export const TASKS_CHANNELS = defineChannels<TasksIpc>()([
  'tasks:list',
  'tasks:get',
  'tasks:retry',
  'tasks:cancel'
])
