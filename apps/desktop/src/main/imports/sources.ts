import { createHash, randomUUID } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { chmod, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { WordCandidate } from '../../shared/ipc/word'
import type { WordPackageStats } from '../word/package'

export type { WordCandidate } from '../../shared/ipc/word'

const STAGING_MARKER = '.mathbank-preflight'
const ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export function isSourceId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value)
}

/** The single-instance lock must be held and no new preflight started yet. */
export async function clearStalePreflights(
  dataDir: string, isRegistered: (id: string) => boolean, signal?: AbortSignal
): Promise<void> {
  const sources = path.join(dataDir, 'sources')
  if (!(await lstat(sources)).isDirectory()) throw new Error('原件目录无效')
  for (const parent of [dataDir, sources]) {
    for (const entry of await readdir(parent, { withFileTypes: true })) {
      if (signal?.aborted) return
      const id = parent === sources ? entry.name : entry.name.startsWith('.word-') && entry.name.slice(6)
      if (!entry.isDirectory() || !isSourceId(id)) continue
      const dir = path.join(parent, entry.name)
      const marker = path.join(dir, STAGING_MARKER)
      const stat = await lstat(marker).catch(() => null)
      if (!stat?.isFile() || stat.size !== 0) continue
      // A crash can occur on either side of the SQLite commit following rename.
      if (parent === sources && isRegistered(id)) await rm(marker)
      else await rm(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

export interface WordSourceDeps {
  dataDir: string
  register?: (candidate: WordCandidate, allowDuplicate: boolean) => void
  findDuplicate: (sha256: string) => string | null
  prepare: (source: string, output: string, signal?: AbortSignal) => Promise<WordPackageStats & { pages: number }>
}

interface Pending {
  candidate: WordCandidate
  source: string
  directory: string
}

/** Hash the same bytes we copy, and limit input even if a file grows while reading. */
async function digest(source: string, signal?: AbortSignal, copyTo?: string): Promise<string> {
  const stat = await lstat(source)
  const max = 256 * 1024 * 1024
  if (!stat.isFile() || !stat.size || stat.size > max) throw new Error('请选择非空且不超过 256 MiB 的 Word 文件')
  const handle = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    if (!(await handle.stat()).isFile()) throw new Error('文件已变化，请重新选择')
    const input = handle.createReadStream({ end: stat.size, signal, autoClose: false })
    const hash = createHash('sha256')
    if (copyTo) {
      input.on('data', (chunk) => hash.update(chunk))
      await pipeline(input, createWriteStream(copyTo, { flags: 'wx', mode: 0o600 }), { signal })
    } else {
      for await (const chunk of input) hash.update(chunk)
    }
    if (input.bytesRead !== stat.size) throw new Error('文件大小已变化，请重新选择')
    return hash.digest('hex')
  } finally {
    await handle.close()
  }
}

/** Paths come only from the native picker or webUtils in the isolated preload. */
export class WordSources {
  private readonly pending = new Map<string, Pending>()
  private readonly publishing = new Set<string>()
  private readonly published = new Map<string, string>()

  constructor(private readonly deps: WordSourceDeps) {}

  private duplicate(sha256: string): string | null {
    return this.published.get(sha256) ?? this.deps.findDuplicate(sha256)
  }

  async stage(source: string, signal?: AbortSignal): Promise<WordCandidate> {
    signal?.throwIfAborted()
    const format = path.extname(source).slice(1).toLowerCase()
    if (!path.isAbsolute(source) || (format !== 'doc' && format !== 'docx')) {
      throw new Error('仅支持 .doc 或 .docx 文件')
    }
    const fileId = randomUUID()
    const root = await realpath(this.deps.dataDir)
    const directory = path.join(root, '.word-' + fileId)
    await mkdir(directory, { mode: 0o700 })
    try {
      await writeFile(path.join(directory, STAGING_MARKER), '', { flag: 'wx' })
      const original = path.join(directory, 'original.' + format)
      const sha256 = await digest(source, signal, original)
      const stats = await this.deps.prepare(original, path.join(directory, 'prepared'), signal)
      signal?.throwIfAborted()
      const sameBatch = Array.from(this.pending.values()).find(p => p.candidate.sha256 === sha256)
      const candidate: WordCandidate = {
        ...stats, fileId, name: path.basename(source), format, sha256,
        duplicateOf: this.duplicate(sha256) ?? sameBatch?.candidate.name ?? null
      }
      this.pending.set(fileId, { source, candidate, directory })
      return structuredClone(candidate)
    } catch (error) {
      await rm(directory, { recursive: true, force: true })
      throw error
    }
  }

  async discard(fileId: string): Promise<void> {
    const item = this.pending.get(fileId)
    if (!item) return
    this.pending.delete(fileId)
    await rm(item.directory, { recursive: true, force: true })
  }

  /** Atomically publish a complete snapshot; never overwrite an earlier import. */
  async confirm(fileId: string, allowDuplicate = false, signal?: AbortSignal): Promise<WordCandidate> {
    const item = this.pending.get(fileId)
    if (!item) throw new Error('预检已失效，请重新选择文件')
    const { candidate, directory, source } = item
    const { sha256, format } = candidate
    if (this.publishing.has(sha256)) throw new Error('相同内容正在导入，请稍后再试')
    const first = Array.from(this.pending.values()).find(p => p.candidate.sha256 === sha256)
    if (!allowDuplicate && (first !== item || this.duplicate(sha256) !== null)) {
      throw new Error('文件内容重复，请确认是否仍然导入')
    }
    this.publishing.add(sha256)
    this.pending.delete(fileId)
    try {
      const original = path.join(directory, 'original.' + format)
      if (await digest(source, signal) !== sha256 || await digest(original, signal) !== sha256) {
        throw new Error('文件已变化，请重新选择')
      }
      const sources = path.join(path.dirname(directory), 'sources')
      if (!(await lstat(sources)).isDirectory()) throw new Error('原件目录无效')
      await chmod(original, 0o400)
      signal?.throwIfAborted()
      const published = path.join(sources, fileId)
      await rename(directory, published)
      try {
        this.deps.register?.(candidate, allowDuplicate)
      } catch (error) {
        // Only roll back the snapshot just published by this operation.
        await rename(published, directory)
        throw error
      }
      // Registration is durable. A leftover marker is retried on next start.
      await rm(path.join(published, STAGING_MARKER)).catch(() => undefined)
      this.published.set(sha256, candidate.name)
      return candidate
    } catch (error) {
      await rm(directory, { recursive: true, force: true })
      throw error
    } finally {
      this.publishing.delete(sha256)
    }
  }
}

/** The renderer never specifies a filesystem path. Page numbers start at one. */
export async function readWordPage(dataDir: string, fileId: string, page: number): Promise<Uint8Array> {
  if (!isSourceId(fileId) ||
      !Number.isSafeInteger(page) || page < 1) throw new Error('对照页参数无效')
  const file = path.join(await realpath(dataDir), 'sources', fileId, 'prepared', 'pages', page + '.png')
  if (await realpath(file) !== file || !(await lstat(file)).isFile()) throw new Error('对照页路径无效')
  return readFile(file)
}
