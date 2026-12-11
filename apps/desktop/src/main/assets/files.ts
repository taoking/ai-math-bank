import { createHash, randomUUID } from 'node:crypto'
import { constants, lstatSync, renameSync } from 'node:fs'
import { lstat, mkdir, open, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { AssetInfo } from '../../shared/ipc/assets'
import { isAssetId } from '../../shared/question'
import { withTransaction, type Database } from '../db'
import { InvalidAssetError } from './errors'
import { IMAGE_EXTENSIONS, MAX_ASSET_BYTES } from './image'

export function assetFilePath(dataDir: string, id: string, mime: AssetInfo['mime']): string | null {
  if (!isAssetId(id) || !Object.hasOwn(IMAGE_EXTENSIONS, mime)) return null
  return path.join(dataDir, 'assets', id.slice(0, 2), `${id}.${IMAGE_EXTENSIONS[mime]}`)
}

export function hashAssetBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

async function checkedAssetPath(dataDir: string, asset: AssetInfo, createShard = false): Promise<string> {
  // Resolve the configured data directory, then keep everything below its actual assets directory.
  const root = await realpath(dataDir)
  const file = assetFilePath(root, asset.id, asset.mime)
  if (!file) throw new InvalidAssetError('invalid asset metadata')
  const assets = path.join(root, 'assets')
  const shard = path.dirname(file)
  if (!(await lstat(assets)).isDirectory()) throw new InvalidAssetError('assets directory is not a real directory')
  if (createShard) {
    try {
      await mkdir(shard)
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error
    }
  }
  if (!(await lstat(shard)).isDirectory() || await realpath(shard) !== shard) {
    throw new InvalidAssetError('asset shard must be a directory inside assets')
  }
  return file
}

export async function readImageFile(file: string, maxSize = MAX_ASSET_BYTES, noFollow = false): Promise<Buffer<ArrayBuffer>> {
  if (noFollow && !(await lstat(file)).isFile()) throw new InvalidAssetError('asset path must be a regular file')
  const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (noFollow ? constants.O_NOFOLLOW ?? 0 : 0)
  const handle = await open(file, flags)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size < 1 || stat.size > maxSize) {
      throw new InvalidAssetError('expected a regular image file within the byte limit')
    }
    const buffer = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    if (offset !== stat.size) throw new InvalidAssetError('file size changed while reading')
    return buffer.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

export async function readStoredAsset(dataDir: string, asset: AssetInfo): Promise<Buffer<ArrayBuffer>> {
  const file = await checkedAssetPath(dataDir, asset)
  const bytes = await readImageFile(file, Math.min(asset.size, MAX_ASSET_BYTES), true)
  if (bytes.length !== asset.size || hashAssetBytes(bytes) !== asset.id) {
    throw new InvalidAssetError('stored file does not match its metadata')
  }
  return bytes
}

/** Publish atomically without overwriting another import. A retry can reuse an already published file. */
export async function publishAsset(db: Database, dataDir: string, asset: AssetInfo, bytes: Buffer): Promise<void> {
  const file = await checkedAssetPath(dataDir, asset, true)
  async function existingMatches(): Promise<boolean> {
    try {
      const existing = await readImageFile(file, asset.size, true)
      if (!existing.equals(bytes)) throw new InvalidAssetError('stored file differs from the imported bytes')
      return true
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return false
      throw error
    }
  }
  if (await existingMatches()) return
  const temp = path.join(path.dirname(file), `.import-${randomUUID()}`)
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 })
    // Serialize the existence check and rename for all writers to this library.
    const published = withTransaction(db, () => {
      if (lstatSync(file, { throwIfNoEntry: false })) return false
      renameSync(temp, file)
      return true
    })
    if (!published && !(await existingMatches())) {
      throw new InvalidAssetError('stored file disappeared during import')
    }
  } finally {
    await rm(temp, { force: true })
  }
}
