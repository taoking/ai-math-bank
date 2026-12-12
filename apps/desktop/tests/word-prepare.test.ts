import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decode, encode } from 'fast-png'
import { zipSync } from 'fflate'
import * as office from '../src/main/word/office'
import { prepareWord, renderWordPreview } from '../src/main/word/prepare'
import { cropPreview } from '../src/main/word/preview'
import { EMPTY_WMF } from '../src/main/word/wmf'

let dir: string, sourcePath: string, outputDir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'word-prepare-'))
  sourcePath = join(dir, 'original.docx')
  outputDir = join(dir, 'output')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

const transparent = Buffer.from(encode({
  width: 3, height: 1, channels: 4,
  data: Buffer.from([0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 128])
}))

describe('on-demand formula previews', () => {
  it('composites alpha on white and trims margins; blank images fail', () => {
    const image = decode(cropPreview(transparent))
    expect([image.width, image.height, image.channels]).toEqual([1, 1, 3])
    expect(Array.from(image.data)).toEqual([127, 127, 127])
    for (const color of [[0, 0, 0, 0], [255, 255, 255, 255]]) {
      const blank = encode({ width: 1, height: 1, channels: 4, data: Buffer.from(color) })
      expect(() => cropPreview(Buffer.from(blank))).toThrow('空白')
    }
  })

  it('uses the cleaned part, refuses missing or skipped previews and reuses matching output', async () => {
    const part = 'word/media/preview.png'
    await writeFile(sourcePath, zipSync({ [part]: transparent, 'word/media/bad.wmf': EMPTY_WMF }))
    const options = { part, cleanedPath: sourcePath, sofficePath: '', outputDir }
    const png = await renderWordPreview(options)
    expect(await renderWordPreview(options)).toBe(png)
    for (const name of ['../outside.png', 'word/media/missing.png', 'word/media/bad.wmf']) {
      await expect(renderWordPreview({ ...options, part: name })).rejects.toThrow('预览')
    }
    expect(await readdir(outputDir)).toHaveLength(1)
  })
})

describe('prepareWord', () => {
  const stats = { equationCount: 0, wmfCleaned: 0, wmfSkipped: 0, warnings: [] }

  it('passes native docx straight to cleaning and converts DOC with its own preserved OLE copy', async () => {
    const converted = vi.fn(async (source: string, format: 'docx' | 'pdf' | 'png'): Promise<string> => {
      const target = join(dir, 'converted.' + format)
      if (format === 'pdf') expect(await readFile(source, 'utf8')).toBe('cleaned')
      await writeFile(target, format === 'pdf' ? '%PDF-1.7' : 'converted')
      return target
    })
    vi.spyOn(office, 'createOffice').mockResolvedValue(converted)
    for (const doc of [false, true]) {
      const original = doc ? join(dir, 'original.doc') : sourcePath
      await writeFile(original, 'original')
      const result = await prepareWord({
        sourcePath: original, outputDir: outputDir + doc, sofficePath: 'fake',
        async cleanPackage({ originalDocPath, docxPath, cleanedPath }) {
          expect(originalDocPath).toBe(doc ? original : undefined)
          expect(await readFile(docxPath, 'utf8')).toBe(doc ? 'converted' : 'original')
          await writeFile(cleanedPath, 'cleaned')
          return stats
        }
      })
      expect(await readFile(original, 'utf8')).toBe('original')
      expect(await readFile(result.pdfPath, 'utf8')).toBe('%PDF-1.7')
      expect((await readdir(outputDir + doc)).sort()).toEqual(['cleaned.docx', 'comparison.pdf'])
    }
    expect(converted.mock.calls.map((call) => call[1])).toEqual(['pdf', 'docx', 'pdf'])
  })

  it('cancels between stages without retaining working files', async () => {
    const controller = new AbortController()
    const convert = vi.fn()
    vi.spyOn(office, 'createOffice').mockResolvedValue(convert)
    await expect(prepareWord({
      sourcePath, sofficePath: 'fake', outputDir, signal: controller.signal,
      async cleanPackage({ cleanedPath }) {
        await writeFile(cleanedPath, 'partial')
        controller.abort()
        return stats
      }
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(convert).not.toHaveBeenCalled()
    expect(await readdir(outputDir)).toEqual([])
  })

  it('removes partial results on collision but does not touch pre-existing files', async () => {
    const pdf = join(dir, 'file.pdf')
    await writeFile(pdf, '%PDF-1.7')
    vi.spyOn(office, 'createOffice').mockResolvedValue(async () => pdf)
    const previous = join(dir, 'comparison.pdf')
    await writeFile(previous, 'old')
    await expect(prepareWord({
      sourcePath, outputDir: dir, sofficePath: 'fake',
      async cleanPackage({ cleanedPath }) {
        await writeFile(cleanedPath, 'new')
        return stats
      }
    })).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await readFile(previous, 'utf8')).toBe('old')
    expect((await readdir(dir)).sort()).toEqual(['comparison.pdf', 'file.pdf'])
  })

  it('rejects an unavailable executable and cleans its isolated profile', async () => {
    await expect(prepareWord({
      sourcePath: join(dir, 'original.doc'), outputDir, sofficePath: join(dir, 'missing')
    })).rejects.toThrow('无法启动 LibreOffice')
    expect(await readdir(outputDir)).toEqual([])
  })

  it('interrupts a live child before returning an abort error', async () => {
    const controller = new AbortController()
    const running = office.runOffice(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], process.env, controller.signal)
    controller.abort()
    await expect(running).rejects.toMatchObject({ name: 'AbortError' })
  })
})
