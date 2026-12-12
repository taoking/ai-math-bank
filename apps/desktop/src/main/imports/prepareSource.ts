import path from 'node:path'
import { prepareWord } from '../word/prepare'
import { runWordJob } from './workerClient'
import type { WordSourceDeps } from './sources'

/** Return metadata only. Internal staging paths become invalid after publication. */
export function prepareSource(soffice: (signal?: AbortSignal) => Promise<string>): WordSourceDeps['prepare'] {
  return async (sourcePath, outputDir, signal) => {
    const { pdfPath, equationCount, wmfCleaned, wmfSkipped, warnings } = await prepareWord({
      sourcePath, outputDir, signal, sofficePath: await soffice(signal),
      async cleanPackage(input, abort) {
        const stats = await runWordJob({ kind: 'clean', input }, abort)
        if (typeof stats === 'number') throw new Error('文档清洗结果无效')
        return stats
      }
    })
    const pages = await runWordJob({ kind: 'pages', pdf: pdfPath, output: path.join(outputDir, 'pages') }, signal)
    if (typeof pages !== 'number') throw new Error('对照页数量无效')
    return { pages, equationCount, wmfCleaned, wmfSkipped, warnings }
  }
}
