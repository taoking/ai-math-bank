import { PDFiumLibrary } from '@hyzyla/pdfium'
import { encode } from 'fast-png'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** Render one page at a time in a worker. Only open the locally generated PDF. */
export async function renderWordPages(pdf: string, output: string): Promise<number> {
  const library = await PDFiumLibrary.init()
  try {
    const document = await library.loadDocument(await readFile(pdf))
    try {
      const count = document.getPageCount()
      if (!count) throw new Error('没有可用于审核的对照页')
      await mkdir(output)
      for (const page of document.pages()) {
        try {
          const { originalWidth: w, originalHeight: h } = page.getOriginalSize()
          if (!(w > 0 && h > 0 && Number.isFinite(w + h))) throw new Error('对照页尺寸无效')
          const scale = Math.min(150 / 72, 4096 / Math.max(w, h))
          const { width, height, data } = await page.render({ scale, colorSpace: 'RGBA' })
          const png = encode({ width, height, data, channels: 4 }, { zlib: { level: 2 } })
          await writeFile(path.join(output, (page.number + 1) + '.png'), png, { flag: 'wx' })
        } finally {
          page.close()
        }
      }
      return count
    } finally {
      document.destroy()
    }
  } finally {
    library.destroy()
  }
}
