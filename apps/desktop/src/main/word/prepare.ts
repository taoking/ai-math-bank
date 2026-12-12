import { constants } from 'node:fs'
import { copyFile, mkdir, mkdtemp, open, rm } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { createOffice } from './office'
import { cleanWordPackage, type WordPackageInput, type WordPackageStats } from './package'

export interface PrepareWordInput {
  sourcePath: string
  outputDir: string
  sofficePath: string
  signal?: AbortSignal
  /** Run CPU-heavy decompression and verification in the import worker. */
  cleanPackage?: (input: WordPackageInput, signal?: AbortSignal) => Promise<WordPackageStats>
}

export interface PreparedWord extends WordPackageStats {
  cleanedPath: string
  pdfPath: string
}

/** outputDir is private to this import. Never overwrite another result or the original. */
export async function prepareWord(options: PrepareWordInput): Promise<PreparedWord> {
  const { sourcePath, sofficePath, signal } = options
  signal?.throwIfAborted()
  const ext = extname(sourcePath).toLowerCase()
  if (ext !== '.doc' && ext !== '.docx') throw new Error('请选择 DOC 或 DOCX 文件')
  const dir = resolve(options.outputDir)
  await mkdir(dir, { recursive: true })
  const temp = await mkdtemp(join(dir, '.office-'))
  const cleanedPath = join(dir, 'cleaned.docx')
  const pdfPath = join(dir, 'comparison.pdf')
  const created: string[] = []
  try {
    const convert = await createOffice(sofficePath, temp, signal)
    const docxPath = ext === '.doc' ? await convert(sourcePath, 'docx') : sourcePath
    signal?.throwIfAborted()
    const input = {
      docxPath, cleanedPath: join(temp, 'cleaned.docx'),
      originalDocPath: ext === '.doc' ? sourcePath : undefined
    }
    const stats = options.cleanPackage ? await options.cleanPackage(input, signal) : cleanWordPackage(input)
    signal?.throwIfAborted()
    const pdf = await convert(input.cleanedPath, 'pdf')
    const handle = await open(pdf)
    try {
      const magic = Buffer.alloc(5)
      await handle.read(magic)
      if (magic.toString() !== '%PDF-') throw new Error('LibreOffice 输出的对照 PDF 无效')
    } finally {
      await handle.close()
    }
    for (const [source, target] of [[input.cleanedPath, cleanedPath], [pdf, pdfPath]] as const) {
      await copyFile(source, target, constants.COPYFILE_EXCL)
      created.push(target)
      signal?.throwIfAborted()
    }
    return { ...stats, cleanedPath, pdfPath }
  } catch (error) {
    for (const target of created) await rm(target, { force: true })
    throw error
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

export { renderWordPreview } from './preview'
