import { parentPort, workerData } from 'node:worker_threads'
import { cleanWordPackage } from '../word/package'
import { renderWordPages } from './pages'
import type { WordJob } from './workerClient'

async function run(job: WordJob): Promise<void> {
  const result = job.kind === 'pages'
    ? await renderWordPages(job.pdf, job.output)
    : cleanWordPackage(job.input)
  parentPort!.postMessage(result)
}

void run(workerData).catch((err: unknown) => {
  throw err instanceof Error ? err : new Error('文档处理失败')
})
