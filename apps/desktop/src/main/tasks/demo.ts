import { TaskError, type TaskTypeDef } from './types'

/**
 * Demo task type "demo:sleep": waits `ms` in `steps` steps, reporting progress.
 * Used by tests and to demonstrate the queue; nothing in the app enqueues it.
 *
 * - `failTimes`: the first N attempts fail (retryable), later ones succeed.
 * - `permanent`: every attempt fails with a non-retryable error.
 */
export interface DemoSleepParams {
  [key: string]: number | boolean
  ms: number
  steps: number
  failTimes: number
  permanent: boolean
}

export const DEMO_SLEEP = 'demo:sleep'

const MAX_MS = 10 * 60_000

function intIn(value: unknown, name: string, min: number, max: number, fallback?: number): number {
  if (value === undefined && fallback !== undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer in [${min}, ${max}]`)
  }
  return value
}

/** Resolve after `ms`, or reject with the abort reason as soon as `signal` aborts. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error)
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal.reason as Error)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export const demoSleepTask: TaskTypeDef<DemoSleepParams, { sleptMs: number; attempt: number }> = {
  type: DEMO_SLEEP,
  parseParams(raw) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new Error('demo:sleep params must be an object')
    }
    const p = raw as Record<string, unknown>
    if (p['permanent'] !== undefined && typeof p['permanent'] !== 'boolean') {
      throw new Error('permanent must be a boolean')
    }
    return {
      ms: intIn(p['ms'], 'ms', 0, MAX_MS),
      steps: intIn(p['steps'], 'steps', 1, 100, 1),
      failTimes: intIn(p['failTimes'], 'failTimes', 0, 100, 0),
      permanent: p['permanent'] === true
    }
  },
  async run({ params, attempt, signal, progress }) {
    const step = params.ms / params.steps
    for (let i = 1; i <= params.steps; i++) {
      await sleep(step, signal)
      progress(i / params.steps, `${i}/${params.steps}`)
    }
    if (params.permanent) throw new TaskError('demo:sleep permanent failure', { retryable: false })
    if (attempt <= params.failTimes) throw new Error(`demo:sleep failing attempt ${attempt}`)
    return { sleptMs: params.ms, attempt }
  }
}
