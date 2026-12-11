import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openAppDatabase, type Database } from '../src/main/db'
import { createHandlers } from '../src/main/handlers'
import { registerIpcHandlers } from '../src/main/ipc/register'
import { DEMO_SLEEP, demoSleepTask } from '../src/main/tasks/demo'
import {
  backoffDelay,
  createDefaultTaskTypes,
  createTaskQueue,
  TaskError,
  TaskNotFoundError,
  TaskQueue,
  TaskStateError,
  TaskTypeRegistry,
  type TaskQueueOptions
} from '../src/main/tasks'
import {
  DEFAULT_BACKOFF,
  MSG_INTERRUPTED_BY_QUIT,
  MSG_INTERRUPTED_BY_RESTART
} from '../src/main/tasks/queue'
import type { TaskInfo, TaskStatus } from '../src/shared/ipc/tasks'
import { createFakeIpc, trustAll } from './helpers/ipc'

let tmp: string
const dbs: Database[] = []
const queues: TaskQueue[] = []

/** Fast backoff so retry tests take milliseconds. */
const FAST: TaskQueueOptions = { backoff: { baseMs: 20, factor: 2, maxMs: 1000 } }

/** Open (and migrate) `<tmp>/<dir>/bank.sqlite`; the same dir again = same database. */
function openDb(dir = 'data'): Database {
  const { db } = openAppDatabase(path.join(tmp, dir))
  dbs.push(db)
  return db
}

function newQueue(db: Database, options: TaskQueueOptions = {}, types = createDefaultTaskTypes()) {
  const queue = new TaskQueue({ db, dataDir: tmp }, types, { ...FAST, ...options })
  queues.push(queue)
  return queue
}

async function waitStatus(queue: TaskQueue, id: number, status: TaskStatus, timeout = 3000) {
  let task: TaskInfo | null = null
  await vi.waitFor(
    () => {
      task = queue.get(id)
      expect(task?.status).toBe(status)
    },
    { timeout, interval: 5 }
  )
  return task as unknown as TaskInfo
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mathbank-tasks-'))
})

afterEach(() => {
  for (const q of queues.splice(0)) q.stop()
  for (const db of dbs.splice(0)) if (db.isOpen) db.close()
  fs.rmSync(tmp, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('tasks table (migration 0002)', () => {
  it('exists and rejects bad status and non-JSON params', () => {
    const db = openDb()
    const insert = db.prepare(
      `INSERT INTO tasks (type, status, params, max_retries, created_at, updated_at)
       VALUES ('demo:sleep', ?, ?, 2, 'x', 'x')`
    )
    expect(() => insert.run('weird', '{}')).toThrow(/CHECK/)
    expect(() => insert.run('queued', 'not json')).toThrow(/CHECK/)
    insert.run('queued', '{"ms":1}')
    expect(db.prepare('SELECT count(*) AS n FROM tasks').get()).toEqual({ n: 1 })
  })
})

describe('task queue: run, fail, retry', () => {
  it('enqueue -> run -> succeeded, with progress and result', async () => {
    const queue = newQueue(openDb())
    queue.start()
    const task = queue.enqueue(DEMO_SLEEP, { ms: 30, steps: 3 })
    expect(task).toMatchObject({ status: 'queued', attempts: 0, retries: 0, maxRetries: 2 })
    expect(task.params).toEqual({ ms: 30, steps: 3, failTimes: 0, permanent: false })

    const done = await waitStatus(queue, task.id, 'succeeded')
    expect(done).toMatchObject({
      attempts: 1,
      retries: 0,
      progress: 1,
      progressMessage: '3/3',
      error: null,
      result: { sleptMs: 30, attempt: 1 }
    })
    expect(done.startedAt).not.toBeNull()
    expect(done.finishedAt).not.toBeNull()
  })

  it('stores intermediate progress while running', async () => {
    const queue = newQueue(openDb())
    queue.start()
    const { id } = queue.enqueue(DEMO_SLEEP, { ms: 400, steps: 4 })
    await vi.waitFor(() => expect(queue.get(id)?.progress).toBe(0.25), { timeout: 2000, interval: 5 })
    expect(queue.get(id)).toMatchObject({ status: 'running', progressMessage: '1/4' })
  })

  it('retries a failed run automatically with backoff, then succeeds', async () => {
    const queue = newQueue(openDb(), { backoff: { baseMs: 500, factor: 2, maxMs: 1000 } })
    queue.start()
    const { id } = queue.enqueue(DEMO_SLEEP, { ms: 0, failTimes: 1 })

    // After the failed first run: queued again, waiting for the backoff.
    await vi.waitFor(() => expect(queue.get(id)?.retries).toBe(1), { timeout: 2000, interval: 5 })
    const retrying = queue.get(id) as TaskInfo
    expect(retrying).toMatchObject({
      status: 'queued',
      attempts: 1,
      error: 'demo:sleep failing attempt 1'
    })
    const delay = Date.parse(String(retrying.runAfter)) - Date.parse(retrying.updatedAt)
    expect(delay).toBe(500)
    await pause(150)
    expect(queue.get(id)?.status).toBe('queued') // not before run_after

    const done = await waitStatus(queue, id, 'succeeded')
    expect(done).toMatchObject({ attempts: 2, retries: 1, error: null, runAfter: null })
  })

  // Regression: pump() used to read the clock twice, so a task whose run_after
  // fell between the reads was neither started nor given a wake-up timer.
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))(
    'never loses the backoff wake-up (clock steps 1 ms per read, baseMs %i)',
    async (baseMs) => {
      let t = Date.parse('2026-01-01T00:00:00.000Z')
      const now = (): Date => new Date(t++)
      const queue = newQueue(openDb(`step-${baseMs}`), {
        now,
        backoff: { baseMs, factor: 2, maxMs: 1000 }
      })
      queue.start()
      const { id } = queue.enqueue(DEMO_SLEEP, { ms: 0, failTimes: 2 })
      expect(await waitStatus(queue, id, 'succeeded', 2000)).toMatchObject({
        attempts: 3,
        retries: 2
      })
    }
  )

  it('fails after the retry limit (default 2 retries = 3 runs); manual retry runs it again', async () => {
    const queue = newQueue(openDb())
    queue.start()
    const { id } = queue.enqueue(DEMO_SLEEP, { ms: 0, failTimes: 3 })
    const failed = await waitStatus(queue, id, 'failed')
    expect(failed).toMatchObject({ attempts: 3, retries: 2, error: 'demo:sleep failing attempt 3' })

    const again = queue.retry(id)
    expect(again).toMatchObject({ status: 'queued', retries: 0, error: null, attempts: 3 })
    const done = await waitStatus(queue, id, 'succeeded')
    expect(done).toMatchObject({ attempts: 4, retries: 0, result: { sleptMs: 0, attempt: 4 } })
  })

  it('does not retry a non-retryable TaskError', async () => {
    const queue = newQueue(openDb())
    queue.start()
    const { id } = queue.enqueue(DEMO_SLEEP, { ms: 0, permanent: true })
    const failed = await waitStatus(queue, id, 'failed')
    expect(failed).toMatchObject({ attempts: 1, retries: 0, error: 'demo:sleep permanent failure' })
  })

  it('honours a per-task retry limit', async () => {
    const queue = newQueue(openDb())
    queue.start()
    const { id } = queue.enqueue(DEMO_SLEEP, { ms: 0, failTimes: 5 }, { maxRetries: 0 })
    expect((await waitStatus(queue, id, 'failed')).attempts).toBe(1)
  })

  it('gives task bodies the injected deps', async () => {
    const types = new TaskTypeRegistry().register({
      type: 'test:deps',
      parseParams: () => null,
      run: async ({ deps }) => ({
        dataDir: deps.dataDir,
        n: Number(deps.db.prepare('SELECT count(*) AS n FROM tasks').get()?.['n'])
      })
    })
    const queue = newQueue(openDb(), {}, types)
    queue.start()
    const { id } = queue.enqueue('test:deps', null)
    expect((await waitStatus(queue, id, 'succeeded')).result).toEqual({ dataDir: tmp, n: 1 })
  })

  it('rejects unknown types and bad params at enqueue', () => {
    const queue = newQueue(openDb())
    expect(() => queue.enqueue('demo:nope', {})).toThrow(/Unknown task type/)
    expect(() => queue.enqueue(DEMO_SLEEP, { ms: -1 })).toThrow(/ms must be/)
    expect(() => queue.enqueue(DEMO_SLEEP, 'x')).toThrow(/object/)
    expect(queue.list()).toEqual([])
  })

  it('fails stored tasks of an unknown type or with invalid params, without retrying', async () => {
    const db = openDb()
    const now = new Date().toISOString()
    const insert = db.prepare(
      `INSERT INTO tasks (type, status, params, max_retries, created_at, updated_at)
       VALUES (?, 'queued', ?, 2, ?, ?)`
    )
    const unknown = Number(insert.run('old:gone', '{}', now, now).lastInsertRowid)
    const bad = Number(insert.run(DEMO_SLEEP, '{"ms":"soon"}', now, now).lastInsertRowid)
    const queue = newQueue(db)
    queue.start()
    expect(await waitStatus(queue, unknown, 'failed')).toMatchObject({
      attempts: 1,
      error: expect.stringContaining('old:gone')
    })
    expect(await waitStatus(queue, bad, 'failed')).toMatchObject({
      attempts: 1,
      error: expect.stringMatching(/Invalid task parameters.*ms must be/)
    })
  })

  it('uses Retry-After of a TaskError when longer than the backoff', async () => {
    const types = new TaskTypeRegistry().register({
      type: 'test:rate-limited',
      parseParams: () => null,
      run: async ({ attempt }) => {
        if (attempt === 1) throw new TaskError('429', { retryAfterMs: 300 })
        return 'ok'
      }
    })
    const queue = newQueue(openDb(), {}, types)
    queue.start()
    const { id } = queue.enqueue('test:rate-limited', null)
    await vi.waitFor(() => expect(queue.get(id)?.retries).toBe(1), { timeout: 2000, interval: 5 })
    const t = queue.get(id) as TaskInfo
    expect(Date.parse(String(t.runAfter)) - Date.parse(t.updatedAt)).toBe(300)
    expect((await waitStatus(queue, id, 'succeeded')).result).toBe('ok')
  })

  it('turns a synchronous throw or a non-JSON result into a failure', async () => {
    const types = new TaskTypeRegistry()
      .register({
        type: 'test:throws',
        parseParams: () => null,
        maxRetries: 0,
        run: () => {
          throw new Error('sync boom')
        }
      })
      .register({
        type: 'test:bigint',
        parseParams: () => null,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately not JSON
        run: async () => 1n as any
      })
    const queue = newQueue(openDb(), {}, types)
    queue.start()
    const a = queue.enqueue('test:throws', null)
    const b = queue.enqueue('test:bigint', null)
    expect((await waitStatus(queue, a.id, 'failed')).error).toBe('sync boom')
    const failedB = await waitStatus(queue, b.id, 'failed')
    expect(failedB).toMatchObject({ attempts: 1, error: expect.stringMatching(/not JSON/) })
  })
})

describe('task queue: cancel', () => {
  it('cancels a queued task before it runs', async () => {
    const queue = newQueue(openDb(), { concurrency: 1 })
    queue.start()
    const first = queue.enqueue(DEMO_SLEEP, { ms: 200 })
    const second = queue.enqueue(DEMO_SLEEP, { ms: 0 })
    expect(queue.cancel(second.id)).toMatchObject({ status: 'cancelled' })
    await waitStatus(queue, first.id, 'succeeded')
    await pause(30)
    expect(queue.get(second.id)).toMatchObject({ status: 'cancelled', attempts: 0 })
  })

  it('cancels a running task: aborts its signal, keeps "cancelled", then can retry', async () => {
    let seenSignal: AbortSignal | undefined
    const types = createDefaultTaskTypes().register({
      type: 'test:ignores-abort',
      parseParams: () => null,
      // Ignores the signal on purpose and still "succeeds" afterwards.
      run: async ({ signal }) => {
        seenSignal = signal
        await pause(500)
        return 'late'
      }
    })
    const logError = vi.fn()
    const queue = newQueue(openDb(), { concurrency: 1, cancelWarnMs: 100, logError }, types)
    queue.start()
    const { id } = queue.enqueue('test:ignores-abort', null)
    const next = queue.enqueue(DEMO_SLEEP, { ms: 0 })
    await waitStatus(queue, id, 'running')

    expect(queue.cancel(id)).toMatchObject({ status: 'cancelled' })
    expect(seenSignal?.aborted).toBe(true)
    // The slot stays busy until the body returns (concurrency is respected) ...
    await pause(150)
    expect(queue.get(next.id)?.status).toBe('queued')
    // ... and the body that ignores its signal is reported.
    expect(logError).toHaveBeenCalledWith(expect.stringMatching(/ignores its abort signal/), undefined)
    // ... and its late result does not overwrite the cancellation.
    await waitStatus(queue, next.id, 'succeeded')
    expect(queue.get(id)).toMatchObject({ status: 'cancelled', result: null })

    queue.retry(id)
    expect((await waitStatus(queue, id, 'succeeded')).result).toBe('late')
  })

  it('a cooperative task stops at once when cancelled', async () => {
    const queue = newQueue(openDb(), { concurrency: 1 })
    queue.start()
    const { id } = queue.enqueue(DEMO_SLEEP, { ms: 5000, steps: 50 })
    const next = queue.enqueue(DEMO_SLEEP, { ms: 0 })
    await waitStatus(queue, id, 'running')
    queue.cancel(id)
    await waitStatus(queue, next.id, 'succeeded', 1000)
    expect(queue.get(id)?.status).toBe('cancelled')
  })

  it('rejects cancel/retry in the wrong status and unknown ids', async () => {
    const queue = newQueue(openDb())
    queue.start()
    const { id } = queue.enqueue(DEMO_SLEEP, { ms: 0 })
    expect(() => queue.retry(id)).toThrow(TaskStateError)
    await waitStatus(queue, id, 'succeeded')
    expect(() => queue.cancel(id)).toThrow(TaskStateError)
    expect(() => queue.retry(id)).toThrow(TaskStateError)
    expect(() => queue.cancel(999)).toThrow(TaskNotFoundError)
    expect(() => queue.retry(999)).toThrow(TaskNotFoundError)
  })
})

describe('task queue: restart', () => {
  it('after a crash, running tasks are interrupted (not re-run), queued ones run, retry works', async () => {
    const db1 = openDb()
    const crashed = newQueue(db1, { concurrency: 1, logError: () => {} })
    crashed.start()
    const running = crashed.enqueue(DEMO_SLEEP, { ms: 5000, steps: 50 })
    const waiting = crashed.enqueue(DEMO_SLEEP, { ms: 0 })
    await waitStatus(crashed, running.id, 'running')
    // Crash: the process dies without stopping the queue.
    db1.close()

    const queue = newQueue(openDb())
    expect(queue.get(running.id)?.status).toBe('running') // as left on disk
    expect(queue.start()).toEqual({ interrupted: 1 })
    expect(queue.get(running.id)).toMatchObject({
      status: 'interrupted',
      error: MSG_INTERRUPTED_BY_RESTART,
      attempts: 1
    })
    expect(queue.list({ status: ['interrupted'] }).map((t) => t.id)).toEqual([running.id])
    await waitStatus(queue, waiting.id, 'succeeded')
    await pause(30)
    expect(queue.get(running.id)?.status).toBe('interrupted') // not re-run automatically

    queue.retry(running.id)
    expect(queue.get(running.id)?.status).toBe('queued')
    await waitStatus(queue, running.id, 'running')
    expect(queue.get(running.id)?.attempts).toBe(2)
  })

  it('quitting marks running tasks interrupted; after reopening they can be retried', async () => {
    const db1 = openDb()
    const first = newQueue(db1)
    first.start()
    const { id } = first.enqueue(DEMO_SLEEP, { ms: 120, steps: 2, failTimes: 1 })
    await waitStatus(first, id, 'running')
    first.stop()
    expect(first.get(id)).toMatchObject({ status: 'interrupted', error: MSG_INTERRUPTED_BY_QUIT })
    db1.close()

    const queue = newQueue(openDb())
    expect(queue.start()).toEqual({ interrupted: 0 })
    expect(queue.get(id)?.status).toBe('interrupted')
    queue.retry(id)
    // attempt 2 > failTimes 1, so it succeeds.
    expect(await waitStatus(queue, id, 'succeeded')).toMatchObject({ attempts: 2 })
  })

  it('cancels an interrupted task', () => {
    const db = openDb()
    const now = new Date().toISOString()
    const id = Number(
      db
        .prepare(
          `INSERT INTO tasks (type, status, params, max_retries, attempts, created_at, updated_at)
           VALUES ('demo:sleep', 'running', '{"ms":0}', 2, 1, ?, ?)`
        )
        .run(now, now).lastInsertRowid
    )
    const queue = newQueue(db)
    queue.start()
    expect(queue.cancel(id)).toMatchObject({ status: 'cancelled' })
  })
})

describe('task queue: concurrency', () => {
  it('never runs more than `concurrency` tasks at once', async () => {
    const db = openDb()
    const queue = newQueue(db, { concurrency: 2 })
    queue.start()
    const ids = Array.from({ length: 6 }, () => queue.enqueue(DEMO_SLEEP, { ms: 60 }).id)
    let maxRunning = 0
    const count = db.prepare("SELECT count(*) AS n FROM tasks WHERE status = 'running'")
    await vi.waitFor(
      () => {
        maxRunning = Math.max(maxRunning, Number(count.get()?.['n']))
        expect(queue.list({ status: ['succeeded'] })).toHaveLength(6)
      },
      { timeout: 3000, interval: 5 }
    )
    expect(maxRunning).toBe(2)
    // FIFO: started in enqueue order.
    const started = ids.map((id) => String(queue.get(id)?.startedAt))
    expect([...started].sort()).toEqual(started)
  })

  it('setConcurrency raises the limit for queued tasks', async () => {
    const db = openDb()
    const queue = newQueue(db, { concurrency: 1 })
    queue.start()
    for (let i = 0; i < 3; i++) queue.enqueue(DEMO_SLEEP, { ms: 300 })
    await vi.waitFor(() => expect(queue.activeCount).toBe(1), { timeout: 1000, interval: 5 })
    queue.setConcurrency(3)
    await vi.waitFor(() => expect(queue.list({ status: ['running'] })).toHaveLength(3), {
      timeout: 1000,
      interval: 5
    })
    expect(() => queue.setConcurrency(0)).toThrow(/positive integer/)
  })
})

describe('backoffDelay', () => {
  it('grows exponentially, is capped, and respects Retry-After', () => {
    const o = DEFAULT_BACKOFF
    expect([0, 1, 2].map((i) => backoffDelay(i, o))).toEqual([2000, 4000, 8000])
    expect(backoffDelay(20, o)).toBe(60_000)
    expect(backoffDelay(0, o, 10_000)).toBe(10_000)
    expect(backoffDelay(0, o, 10)).toBe(2000)
    expect(backoffDelay(0, o, 10 * 60_000)).toBe(60_000)
  })
})

describe('task type registry', () => {
  it('rejects bad names, duplicates and bad retry limits', () => {
    const def = { parseParams: () => null, run: async () => undefined }
    expect(() => new TaskTypeRegistry().register({ ...def, type: 'NoColon' })).toThrow(/domain:action/)
    expect(() =>
      new TaskTypeRegistry().register(demoSleepTask).register(demoSleepTask)
    ).toThrow(/twice/)
    expect(() =>
      new TaskTypeRegistry().register({ ...def, type: 'a:b', maxRetries: -1 })
    ).toThrow(/maxRetries/)
    expect(createDefaultTaskTypes().has(DEMO_SLEEP)).toBe(true)
  })
})

describe('tasks IPC', () => {
  function setup() {
    const db = openDb()
    const queue = createTaskQueue({ db, dataDir: tmp }, FAST)
    queues.push(queue)
    const handlers = createHandlers({
      appVersion: '0',
      platform: 'darwin',
      dataDir: tmp,
      db,
      tasks: queue
    })
    const fake = createFakeIpc()
    registerIpcHandlers(fake.ipcMain, handlers, { isTrustedSender: trustAll })
    return { queue, invoke: fake.invoke }
  }

  it('lists, gets, cancels and retries through IPC', async () => {
    const { queue, invoke } = setup()
    queue.start()
    const a = queue.enqueue(DEMO_SLEEP, { ms: 0 })
    const b = queue.enqueue(DEMO_SLEEP, { ms: 0, permanent: true })
    await waitStatus(queue, a.id, 'succeeded')
    await waitStatus(queue, b.id, 'failed')

    const all = (await invoke('tasks:list')) as TaskInfo[]
    expect(all.map((t) => t.id)).toEqual([b.id, a.id]) // newest first
    expect(await invoke('tasks:list', { status: ['failed'] })).toEqual([queue.get(b.id)])
    expect(await invoke('tasks:list', { type: 'other:type' })).toEqual([])
    expect(await invoke('tasks:list', { limit: 1 })).toHaveLength(1)
    expect(await invoke('tasks:get', a.id)).toEqual(queue.get(a.id))
    expect(await invoke('tasks:get', 999)).toBeNull()

    expect(await invoke('tasks:retry', b.id)).toMatchObject({ status: 'queued' })
    expect(await invoke('tasks:cancel', b.id)).toMatchObject({ status: 'cancelled' })
    await expect(invoke('tasks:cancel', a.id)).rejects.toThrow(TaskStateError)
  })

  it('validates arguments', async () => {
    const { invoke } = setup()
    await expect(invoke('tasks:get', '1')).rejects.toThrow(/positive integer/)
    await expect(invoke('tasks:get', 0)).rejects.toThrow(/positive integer/)
    await expect(invoke('tasks:retry')).rejects.toThrow(/positive integer/)
    await expect(invoke('tasks:cancel', 1, 2)).rejects.toThrow(/positive integer/)
    await expect(invoke('tasks:list', { status: ['done'] })).rejects.toThrow(/status/)
    await expect(invoke('tasks:list', { limit: 5000 })).rejects.toThrow(/limit/)
    await expect(invoke('tasks:list', { sql: '1' })).rejects.toThrow(/unknown keys/)
    await expect(invoke('tasks:list', [])).rejects.toThrow(/object/)
    await expect(invoke('tasks:list', {}, {})).rejects.toThrow(/at most one/)
  })

  it('answers immediately while tasks are running', async () => {
    const { queue, invoke } = setup()
    queue.start()
    const ids = [1, 2, 3].map(() => queue.enqueue(DEMO_SLEEP, { ms: 600, steps: 6 }).id)
    await vi.waitFor(() => expect(queue.list({ status: ['running'] })).toHaveLength(2), {
      timeout: 1000,
      interval: 5
    })
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now()
      const listed = (await invoke('tasks:list', { status: ['running'] })) as TaskInfo[]
      expect(performance.now() - t0).toBeLessThan(200)
      expect(listed).toHaveLength(2)
      await pause(20)
    }
    // Progress is visible by polling while the tasks are still running.
    await vi.waitFor(
      async () => {
        const t = (await invoke('tasks:get', ids[0])) as TaskInfo
        expect(t.status).toBe('running')
        expect(t.progress).toBeGreaterThan(0)
      },
      { timeout: 1000, interval: 10 }
    )
  })

  it('creating the queue and handlers does not touch the database', () => {
    const db = openDb()
    db.exec('DROP TABLE tasks')
    expect(() => {
      const tasks = createTaskQueue({ db, dataDir: tmp })
      createHandlers({ appVersion: '0', platform: 'darwin', dataDir: tmp, db, tasks })
    }).not.toThrow()
  })
})
