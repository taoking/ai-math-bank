import path from 'node:path'
import { Worker } from 'node:worker_threads'
import type { WordPackageInput, WordPackageStats } from '../word/package'

export type WordJob =
  | { kind: 'pages'; pdf: string; output: string }
  | { kind: 'clean'; input: WordPackageInput }

/** Wait for exit before the caller releases the staging directory. */
export function runWordJob(job: WordJob, signal?: AbortSignal): Promise<number | WordPackageStats> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const worker = new Worker(path.join(__dirname, 'word-worker.js'), { workerData: job })
    const abort = (): void => { void worker.terminate() }
    signal?.addEventListener('abort', abort, { once: true })
    let failure: Error | undefined
    let result: number | WordPackageStats | undefined
    worker.once('message', (message) => { result = message })
    worker.once('error', (error) => { failure = error })
    worker.once('exit', (code) => {
      signal?.removeEventListener('abort', abort)
      if (signal?.aborted) reject(signal.reason)
      else if (failure || code !== 0 || result === undefined) reject(failure ?? new Error('文档处理进程异常退出'))
      else resolve(result)
    })
  })
}
