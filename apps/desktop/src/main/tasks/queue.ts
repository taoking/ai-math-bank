import {
  CANCELLABLE_STATUSES,
  RETRYABLE_STATUSES,
  type JsonValue,
  type TaskInfo,
  type TaskListQuery
} from '../../shared/ipc/tasks'
import { TaskStore } from './store'
import { TaskError, type TaskDeps, type TaskTypeRegistry } from './types'

export interface BackoffOptions {
  /** Delay before the first automatic retry. */
  baseMs: number
  /** Multiplier per further retry. */
  factor: number
  /** Upper bound of any delay (also caps a TaskError's retryAfterMs). */
  maxMs: number
}

export interface TaskQueueOptions {
  /** Tasks running at the same time (default 2, design §6.2 "并发 2"). */
  concurrency?: number
  /** Automatic retries after a failed run, unless the task type sets its own (default 2, §6.2). */
  maxRetries?: number
  /** Exponential backoff between automatic retries (default 2 s, x2, at most 60 s). */
  backoff?: Partial<BackoffOptions>
  /**
   * A cancelled task whose body has not returned after this long is logged as
   * a warning (it still holds its concurrency slot). Default 30 s.
   */
  cancelWarnMs?: number
  /** Clock (tests). */
  now?: () => Date
  /** Where internal problems are reported (default console.error). */
  logError?: (message: string, err: unknown) => void
}

export const DEFAULT_CONCURRENCY = 2
export const DEFAULT_MAX_RETRIES = 2
export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 2000, factor: 2, maxMs: 60_000 }
export const DEFAULT_CANCEL_WARN_MS = 30_000
/** Stored error messages are cut to this many characters. */
export const MAX_ERROR_LENGTH = 2000

/** Error messages stored on tasks (shown to the teacher, so in Chinese). */
export const MSG_INTERRUPTED_BY_RESTART = '应用上次退出时任务正在运行，已中断。可以重试。'
export const MSG_INTERRUPTED_BY_QUIT = '应用退出时任务正在运行，已中断。可以重试。'
export const msgUnknownType = (type: string): string =>
  `未知的任务类型 ${type}（可能来自其他版本的程序）。`

/** `tasks:get/retry/cancel` with an id that does not exist. */
export class TaskNotFoundError extends Error {
  override name = 'TaskNotFoundError'
  constructor(id: number) {
    super(`Task ${id} not found`)
  }
}

/** Retry/cancel in a status that does not allow it. */
export class TaskStateError extends Error {
  override name = 'TaskStateError'
}

/** Abort reasons handed to a running task's AbortSignal. */
export class TaskCancelledError extends Error {
  override name = 'TaskCancelledError'
}
export class TaskInterruptedError extends Error {
  override name = 'TaskInterruptedError'
}

/** Delay before automatic retry number `retryIndex + 1`. */
export function backoffDelay(
  retryIndex: number,
  options: BackoffOptions,
  retryAfterMs?: number
): number {
  const exp = options.baseMs * options.factor ** retryIndex
  const delay = retryAfterMs !== undefined ? Math.max(retryAfterMs, exp) : exp
  return Math.min(Math.max(0, delay), options.maxMs)
}

function errorText(err: unknown): string {
  const text = err instanceof Error ? err.message || err.name : String(err)
  return text.length > MAX_ERROR_LENGTH ? `${text.slice(0, MAX_ERROR_LENGTH - 1)}…` : text
}

interface ActiveRun {
  attempt: number
  controller: AbortController
  /** Armed on cancel: warns if the body ignores the abort. */
  cancelWarnTimer?: NodeJS.Timeout
}

/**
 * Persistent task queue executor. All state lives in the `tasks` table; this
 * object only tracks the runs in flight.
 *
 * Lifecycle: `start()` once after the database is open (marks tasks left
 * "running" by a previous process as interrupted, then begins executing
 * queued tasks); `stop()` before closing the database (aborts runs, marks them
 * interrupted). Interrupted tasks are never re-run automatically.
 *
 * Task bodies are async and run on the main event loop, so IPC keeps being
 * served while they wait on I/O. Scheduling is always deferred (setImmediate),
 * so enqueue/retry/cancel return right away.
 */
export class TaskQueue {
  private readonly store: TaskStore
  private readonly active = new Map<number, ActiveRun>()
  private readonly defaultMaxRetries: number
  private readonly backoff: BackoffOptions
  private readonly cancelWarnMs: number
  private readonly now: () => Date
  private readonly logError: (message: string, err: unknown) => void
  private concurrency: number
  private started = false
  private stopped = false
  private pumpScheduled = false
  private wakeTimer: NodeJS.Timeout | undefined

  /** Does not touch the database until `start()` or the first call. */
  constructor(
    private readonly deps: TaskDeps,
    private readonly types: TaskTypeRegistry,
    options: TaskQueueOptions = {}
  ) {
    this.store = new TaskStore(deps.db)
    this.concurrency = checkConcurrency(options.concurrency ?? DEFAULT_CONCURRENCY)
    this.defaultMaxRetries = checkRetries(options.maxRetries ?? DEFAULT_MAX_RETRIES)
    this.backoff = { ...DEFAULT_BACKOFF, ...options.backoff }
    this.cancelWarnMs = options.cancelWarnMs ?? DEFAULT_CANCEL_WARN_MS
    this.now = options.now ?? (() => new Date())
    this.logError = options.logError ?? ((message, err) => console.error(`[tasks] ${message}`, err))
  }

  /** Mark tasks left running by a previous process as interrupted, then start executing. */
  start(): { interrupted: number } {
    if (this.started) throw new Error('TaskQueue already started')
    this.started = true
    const interrupted = this.store.interruptRunning(MSG_INTERRUPTED_BY_RESTART, this.iso())
    this.schedulePump()
    return { interrupted }
  }

  /**
   * Stop executing: abort every run and mark it interrupted. Synchronous, so it
   * can run in `will-quit` right before the database is closed. Anything a
   * run does afterwards is ignored.
   */
  stop(): void {
    if (this.stopped) return
    this.stopped = true
    if (this.wakeTimer) clearTimeout(this.wakeTimer)
    this.wakeTimer = undefined
    for (const run of this.active.values()) {
      clearTimeout(run.cancelWarnTimer)
      run.controller.abort(new TaskInterruptedError('The app is quitting'))
    }
    this.active.clear()
    if (this.started) {
      try {
        this.store.interruptRunning(MSG_INTERRUPTED_BY_QUIT, this.iso())
      } catch (err) {
        // Not fatal: the next start() marks them interrupted anyway.
        this.logError('could not mark running tasks interrupted on stop', err)
      }
    }
  }

  get isRunning(): boolean {
    return this.started && !this.stopped
  }

  /** Number of runs in flight (including cancelled ones that have not returned yet). */
  get activeCount(): number {
    return this.active.size
  }

  setConcurrency(n: number): void {
    this.concurrency = checkConcurrency(n)
    this.schedulePump()
  }

  /**
   * Add a task. `params` go through the type's `parseParams` first (throws on
   * an unknown type or bad params). Returns the stored task (status "queued").
   */
  enqueue(type: string, params: unknown, options: { maxRetries?: number } = {}): TaskInfo {
    const def = this.types.get(type)
    if (!def) throw new Error(`Unknown task type: ${type}`)
    const parsed = def.parseParams(params)
    const maxRetries = checkRetries(options.maxRetries ?? def.maxRetries ?? this.defaultMaxRetries)
    const task = this.store.insert(type, parsed, maxRetries, this.iso())
    this.schedulePump()
    return task
  }

  get(id: number): TaskInfo | null {
    return this.store.get(id)
  }

  list(query?: TaskListQuery): TaskInfo[] {
    return this.store.list(query)
  }

  /** failed / cancelled / interrupted -> queued, with a fresh automatic-retry budget. */
  retry(id: number): TaskInfo {
    const task = this.store.get(id)
    if (!task) throw new TaskNotFoundError(id)
    if (!RETRYABLE_STATUSES.includes(task.status)) {
      throw new TaskStateError(`Task ${id} is ${task.status}; only failed, cancelled or interrupted tasks can be retried`)
    }
    if (!this.store.requeue(id, task.status, this.iso())) {
      throw new TaskStateError(`Task ${id} changed status; try again`)
    }
    this.schedulePump()
    return this.store.mustGet(id)
  }

  /**
   * queued / running / interrupted -> cancelled. A running task's signal is
   * aborted; its slot is freed once its body returns.
   */
  cancel(id: number): TaskInfo {
    const task = this.store.get(id)
    if (!task) throw new TaskNotFoundError(id)
    if (!CANCELLABLE_STATUSES.includes(task.status)) {
      throw new TaskStateError(`Task ${id} is ${task.status}; only queued, running or interrupted tasks can be cancelled`)
    }
    if (!this.store.markCancelled(id, task.status, this.iso())) {
      throw new TaskStateError(`Task ${id} changed status; try again`)
    }
    const run = this.active.get(id)
    if (run) {
      run.controller.abort(new TaskCancelledError(`Task ${id} was cancelled`))
      // The slot is not freed by force (that would let an uncooperative body
      // keep running beyond the concurrency limit); just make it visible.
      run.cancelWarnTimer = setTimeout(() => {
        if (this.active.get(id) === run) {
          this.logError(
            `task ${id} (${task.type}) was cancelled ${this.cancelWarnMs} ms ago but its body ` +
              'has not returned; it ignores its abort signal and still holds a slot',
            undefined
          )
        }
      }, this.cancelWarnMs)
      run.cancelWarnTimer.unref()
    }
    return this.store.mustGet(id)
  }

  private iso(): string {
    return this.now().toISOString()
  }

  private schedulePump(): void {
    if (!this.isRunning || this.pumpScheduled) return
    this.pumpScheduled = true
    setImmediate(() => {
      this.pumpScheduled = false
      try {
        this.pump()
      } catch (err) {
        this.logError('scheduling failed', err)
      }
    })
  }

  /** Start runnable tasks up to the concurrency limit; arm a timer for the next backoff. */
  private pump(): void {
    if (!this.isRunning) return
    // One `now` for both queries: a queued task is then either due (picked
    // below, or left for the next settle when all slots are busy) or in the
    // future (found by nextWakeTime). Reading the clock twice could put a
    // task's run_after between the two reads and lose its wake-up.
    const now = this.now()
    const nowIso = now.toISOString()
    while (this.active.size < this.concurrency) {
      const next = this.store.nextRunnable(nowIso, [...this.active.keys()])
      if (!next) break
      this.launch(next)
    }
    if (this.wakeTimer) clearTimeout(this.wakeTimer)
    this.wakeTimer = undefined
    const wake = this.store.nextWakeTime(nowIso)
    if (wake !== null) {
      // > 0 because wake > now; a timer that fires early just re-arms.
      const delay = Math.max(1, Date.parse(wake) - now.getTime())
      this.wakeTimer = setTimeout(() => {
        this.wakeTimer = undefined
        this.schedulePump()
      }, delay)
    }
  }

  private launch(task: TaskInfo): void {
    const attempt = task.attempts + 1
    if (!this.store.markRunning(task.id, attempt, this.iso())) return
    const run: ActiveRun = { attempt, controller: new AbortController() }
    this.active.set(task.id, run)
    const { signal } = run.controller

    // Always asynchronous: a task body that throws synchronously becomes a rejection.
    const body: Promise<JsonValue | void> = Promise.resolve().then(() => {
      const def = this.types.get(task.type)
      if (!def) throw new TaskError(msgUnknownType(task.type), { retryable: false })
      let params: JsonValue
      try {
        params = def.parseParams(task.params)
      } catch (err) {
        throw new TaskError(`Invalid task parameters: ${errorText(err)}`, { retryable: false, cause: err })
      }
      return def.run({
        taskId: task.id,
        deps: this.deps,
        params,
        attempt,
        signal,
        progress: (fraction, message) => this.reportProgress(task.id, run, fraction, message)
      })
    })

    void body.then(
      (result) => this.settle(task.id, run, { ok: true, result }),
      (err: unknown) => this.settle(task.id, run, { ok: false, err })
    )
  }

  private reportProgress(id: number, run: ActiveRun, fraction: number, message?: string): void {
    if (this.stopped || run.controller.signal.aborted || !Number.isFinite(fraction)) return
    const value = Math.min(1, Math.max(0, fraction))
    try {
      this.store.setProgress(id, run.attempt, value, message ?? null, this.iso())
    } catch (err) {
      this.logError(`could not store progress of task ${id}`, err)
    }
  }

  private settle(
    id: number,
    run: ActiveRun,
    outcome: { ok: true; result: JsonValue | void } | { ok: false; err: unknown }
  ): void {
    clearTimeout(run.cancelWarnTimer)
    if (this.active.get(id) === run) this.active.delete(id)
    if (this.stopped) return
    try {
      if (outcome.ok) {
        let result: string | null
        try {
          result = outcome.result === undefined ? null : JSON.stringify(outcome.result)
        } catch (err) {
          this.finishFailed(id, run, new TaskError(`Result is not JSON: ${errorText(err)}`, { retryable: false }))
          return
        }
        this.store.markSucceeded(id, run.attempt, result, this.iso())
      } else {
        this.finishFailed(id, run, outcome.err)
      }
    } catch (err) {
      this.logError(`could not store the outcome of task ${id}`, err)
    } finally {
      this.schedulePump()
    }
  }

  private finishFailed(id: number, run: ActiveRun, err: unknown): void {
    const task = this.store.get(id)
    // Cancelled (or otherwise moved on) while running: keep that status.
    if (!task || task.status !== 'running' || task.attempts !== run.attempt) return
    const message = errorText(err)
    const retryable = !(err instanceof TaskError) || err.retryable
    if (retryable && task.retries < task.maxRetries) {
      const retryAfterMs = err instanceof TaskError ? err.retryAfterMs : undefined
      const delay = backoffDelay(task.retries, this.backoff, retryAfterMs)
      const now = this.now()
      const runAfter = new Date(now.getTime() + delay).toISOString()
      this.store.markRetrying(id, run.attempt, message, runAfter, now.toISOString())
    } else {
      this.store.markFailed(id, run.attempt, message, this.iso())
    }
  }
}

function checkConcurrency(n: number): number {
  if (!Number.isInteger(n) || n < 1) throw new Error(`Concurrency must be a positive integer: ${n}`)
  return n
}

function checkRetries(n: number): number {
  if (!Number.isInteger(n) || n < 0) throw new Error(`maxRetries must be a non-negative integer: ${n}`)
  return n
}
