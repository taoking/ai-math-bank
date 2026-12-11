import type { JsonValue } from '../../shared/ipc/tasks'
import type { Database } from '../db'

/**
 * Services task bodies may use, passed in explicitly when the queue is created
 * (src/main/index.ts) so tests can substitute them. S3 adds the model adapter,
 * settings etc. here.
 */
export interface TaskDeps {
  /** The app's database connection (same one the IPC handlers use). */
  db: Database
  /** Absolute data directory (sources/, assets/, exports/ ...). */
  dataDir: string
}

/** What a task body gets for one run (attempt). */
export interface TaskRunContext<P> {
  taskId: number
  /** Services (database, data directory ...); see `TaskDeps`. */
  deps: TaskDeps
  /** Parameters, already checked by `parseParams`. */
  params: P
  /** 1 for the first run, 2 for the first retry, ... (counts manual retries too). */
  attempt: number
  /**
   * Aborted when the task is cancelled or the app quits. Task bodies MUST
   * respond to it: check it between steps and pass it to fetch / child
   * processes, then return promptly. Until the body returns, a cancelled task
   * keeps its concurrency slot. Anything reported or returned after the abort
   * is ignored.
   */
  signal: AbortSignal
  /** Report progress: `fraction` 0..1 (clamped), optional short message. */
  progress(fraction: number, message?: string): void
}

/**
 * One kind of background task (e.g. "demo:sleep", later "import:docx").
 * Register it in `createDefaultTaskTypes` (src/main/tasks/index.ts).
 */
export interface TaskTypeDef<P extends JsonValue, R extends JsonValue | void> {
  /** "<domain>:<action>", unique. */
  type: string
  /**
   * Validate and normalise parameters. Called when enqueuing (throw = reject
   * the enqueue) and again before every run (stored JSON from an older version).
   * Parameters and error messages are stored and shown to the renderer: never
   * put API keys (or URLs containing them) in either.
   */
  parseParams(raw: unknown): P
  /**
   * The task body. Must be asynchronous and must not block the main process for
   * long stretches (CPU-heavy work belongs in a worker; not needed in S1).
   * Resolve with a JSON result (or nothing); reject to fail the attempt. Errors
   * are retried with backoff up to `maxRetries` unless they are a
   * `TaskError` with `retryable: false`.
   */
  run(ctx: TaskRunContext<P>): Promise<R>
  /** Automatic retry limit for this type (default: the queue's, i.e. 2). */
  maxRetries?: number
}

/** Type-erased form stored in the registry. */
export interface RegisteredTaskType {
  type: string
  maxRetries: number | undefined
  parseParams(raw: unknown): JsonValue
  run(ctx: TaskRunContext<JsonValue>): Promise<JsonValue | void>
}

export interface TaskErrorOptions {
  /** false = fail at once, no automatic retry (bad input, missing file ...). Default true. */
  retryable?: boolean
  /** Wait at least this long before the retry (e.g. HTTP 429 Retry-After). */
  retryAfterMs?: number
  cause?: unknown
}

/** Error a task body can throw to control retrying. Other errors are retryable. */
export class TaskError extends Error {
  override name = 'TaskError'
  readonly retryable: boolean
  readonly retryAfterMs: number | undefined

  constructor(message: string, options: TaskErrorOptions = {}) {
    super(message, { cause: options.cause })
    this.retryable = options.retryable ?? true
    this.retryAfterMs = options.retryAfterMs
  }
}

/** Task type names: "<domain>:<action>" in lower case. */
const TYPE_PATTERN = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/

/** Task types known to a queue. */
export class TaskTypeRegistry {
  private readonly types = new Map<string, RegisteredTaskType>()

  register<P extends JsonValue, R extends JsonValue | void>(def: TaskTypeDef<P, R>): this {
    if (!TYPE_PATTERN.test(def.type)) {
      throw new Error(`Task type must look like "domain:action": ${def.type}`)
    }
    if (this.types.has(def.type)) throw new Error(`Task type registered twice: ${def.type}`)
    if (def.maxRetries !== undefined && !(Number.isInteger(def.maxRetries) && def.maxRetries >= 0)) {
      throw new Error(`Task type ${def.type}: maxRetries must be a non-negative integer`)
    }
    this.types.set(def.type, {
      type: def.type,
      maxRetries: def.maxRetries,
      parseParams: (raw) => def.parseParams(raw),
      // Params of a stored task went through def.parseParams just before the run.
      run: (ctx) => def.run(ctx as TaskRunContext<P>)
    })
    return this
  }

  get(type: string): RegisteredTaskType | undefined {
    return this.types.get(type)
  }

  has(type: string): boolean {
    return this.types.has(type)
  }
}
