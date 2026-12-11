import { mkdtemp, mkdir, readFile, readdir, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assetFilePath } from '../src/main/assets/files'
import { MAX_ASSET_BYTES, readImageHeader } from '../src/main/assets/image'
import { createAssetProtocolHandler, resolveAssetRequest } from '../src/main/assets/protocol'
import { openAppDatabase, type Database } from '../src/main/db'
import { createAssetsHandlers } from '../src/main/handlers/assets'
import { IpcValidationError, registerIpcHandlers } from '../src/main/ipc/register'
import { createTaskQueue } from '../src/main/tasks'
import type { AssetInfo } from '../src/shared/ipc/assets'
import { EXAMPLE_ASSET_ID, EXAMPLE_IMAGE_BASE64 } from '../src/shared/question'
import { createFakeIpc, stubHandlers, trustAll } from './helpers/ipc'

const png = Buffer.from(EXAMPLE_IMAGE_BASE64, 'base64')
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const missingId = 'b'.repeat(64)
const url = `mathbank-asset://${EXAMPLE_ASSET_ID}`
const assetInfo: AssetInfo = { id: EXAMPLE_ASSET_ID, mime: 'image/png', size: png.length, width: 160, height: 106, derivedFrom: null }

let db: Database
let baseDir: string
let dataDir: string

beforeEach(async () => {
  baseDir = await mkdtemp(path.join(tmpdir(), 'mathbank-assets-'))
  dataDir = path.join(baseDir, 'data')
  db = openAppDatabase(dataDir).db
})

afterEach(async () => {
  db.close()
  await rm(baseDir, { force: true, recursive: true })
})

function handlers(chooseFile?: () => Promise<string | null>) {
  return createAssetsHandlers({ db, dataDir, appVersion: 'test', platform: process.platform, tasks: createTaskQueue({ db, dataDir }) }, chooseFile)
}

function setup(chooseFile?: () => Promise<string | null>) {
  const def = handlers(chooseFile)
  const { ipcMain, invoke } = createFakeIpc()
  registerIpcHandlers(ipcMain, stubHandlers(def), { isTrustedSender: trustAll })
  return { invoke, def }
}

function request(target: string, origin?: string): Request {
  return new Request(target, origin ? { headers: { Origin: origin } } : undefined)
}

describe('assets IPC', () => {
  it('deduplicates concurrent and repeated import of the same bytes and stores a single original', async () => {
    const { invoke } = setup()
    expect(await Promise.all([invoke('assets:importBytes', png), invoke('assets:importBytes', png)]))
      .toEqual([assetInfo, assetInfo])
    expect(await invoke('assets:importBytes', png)).toEqual(assetInfo)
    const dir = path.join(dataDir, 'assets', EXAMPLE_ASSET_ID.slice(0, 2))
    expect(await readdir(dir)).toEqual([`${EXAMPLE_ASSET_ID}.png`])
    expect(await readFile(path.join(dir, `${EXAMPLE_ASSET_ID}.png`))).toEqual(png)
    expect(db.prepare('SELECT count(*) AS count FROM assets').get()).toEqual({ count: 1 })
    expect(await invoke('assets:getInfo', EXAMPLE_ASSET_ID)).toEqual(assetInfo)
  })

  it('records derived provenance and preserves the first import of identical bytes', async () => {
    const { invoke } = setup()
    await invoke('assets:importBytes', png)
    await expect(invoke('assets:importBytes', gif, { derivedFrom: missingId })).rejects.toThrow(/AssetNotFoundError/)
    const derived = await invoke('assets:importBytes', gif, { derivedFrom: EXAMPLE_ASSET_ID }) as AssetInfo
    expect(derived).toMatchObject({ mime: 'image/gif', width: 1, height: 1, derivedFrom: EXAMPLE_ASSET_ID })
    expect(derived.id).not.toBe(EXAMPLE_ASSET_ID)
    expect(await invoke('assets:importBytes', gif)).toEqual(derived)
    expect(await invoke('assets:importBytes', png, { derivedFrom: EXAMPLE_ASSET_ID })).toEqual(assetInfo)
    expect(await invoke('assets:getInfo', missingId)).toBeNull()
  })

  it('rejects non-images, oversize input, invalid ids and unsupported argument types', async () => {
    const { invoke } = setup()
    await expect(invoke('assets:importBytes', new Uint8Array(MAX_ASSET_BYTES + 1))).rejects.toThrow(/20 MiB/)
    await expect(invoke('assets:importBytes', Buffer.from('<svg onload="bad"/>'))).rejects.toThrow(/InvalidAssetError/)
    await expect(invoke('assets:importBytes', png.subarray(0, 33))).rejects.toThrow(/InvalidAssetError/)
    await expect(invoke('assets:importBytes', [1, 2, 3])).rejects.toThrow(IpcValidationError)
    await expect(invoke('assets:importBytes', new Uint16Array(2))).rejects.toThrow(IpcValidationError)
    await expect(invoke('assets:importBytes', png, { derivedFrom: '../image.png' })).rejects.toThrow(IpcValidationError)
    await expect(invoke('assets:importBytes', png, { mime: 'image/png' })).rejects.toThrow(IpcValidationError)
    await expect(invoke('assets:getInfo', EXAMPLE_ASSET_ID.toUpperCase())).rejects.toThrow(IpcValidationError)
    expect(db.prepare('SELECT count(*) AS count FROM assets').get()).toEqual({ count: 0 })
  })

  it('only reads a file picked by the main process and derives the format from bytes', async () => {
    const file = path.join(baseDir, 'picked.jpg')
    await writeFile(file, png)
    const pick = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null).mockResolvedValue(file)
    const { invoke } = setup(pick)
    await expect(invoke('assets:importFile', file)).rejects.toThrow(IpcValidationError)
    expect(pick).not.toHaveBeenCalled()
    expect(await invoke('assets:importFile')).toBeNull()
    expect(await invoke('assets:importFile')).toEqual(assetInfo)
    await truncate(file, MAX_ASSET_BYTES + 1)
    await expect(invoke('assets:importFile')).rejects.toThrow(/byte limit/)
  })

  it('can recover the metadata of an already published original after an interrupted import', async () => {
    const file = assetFilePath(dataDir, EXAMPLE_ASSET_ID, 'image/png')!
    await mkdir(path.dirname(file))
    await writeFile(file, png)
    const { invoke } = setup()
    expect(await invoke('assets:getInfo', EXAMPLE_ASSET_ID)).toBeNull()
    expect(await invoke('assets:importBytes', png)).toEqual(assetInfo)
    expect(await readFile(file)).toEqual(png)
  })
})

describe('asset protocol', () => {
  it('resolves a lowercase id and refuses invalid syntax and write methods', () => {
    const resolve = (target: string, method = 'GET') => resolveAssetRequest({ url: target, method })
    for (const target of [
      `mathbank-asset://${EXAMPLE_ASSET_ID.toUpperCase()}`, 'mathbank-asset://short',
      `${url}/../bank.sqlite`, `${url}/%2e%2e/bank.sqlite`, `${url}/../`, `${url}/%2F`, `${url}\\secret`,
      `${url}?q=1`, `${url}#x`, `${url}:123`, `${url}\n`,
      `mathbank-asset://a@${EXAMPLE_ASSET_ID}`, `file://${EXAMPLE_ASSET_ID}/`
    ]) expect(resolve(target)).toEqual({ status: 400 })
    expect(resolve(url, 'POST')).toEqual({ status: 405 })
    expect(resolve(`${url}/`)).toEqual({ status: 200, id: EXAMPLE_ASSET_ID })
    expect(assetFilePath(dataDir, '../../bank.sqlite', 'image/png')).toBeNull()
    expect(assetFilePath(dataDir, EXAMPLE_ASSET_ID, '../bank.sqlite' as AssetInfo['mime'])).toBeNull()
  })

  it('serves only registered local bytes with the right type and allowed image CORS origin', async () => {
    const { invoke, def } = setup()
    const lookup = vi.fn((id: string) => def['assets:getInfo'].handle(id) as AssetInfo | null)
    const handle = createAssetProtocolHandler(dataDir, lookup, 'http://localhost:5173')
    expect((await handle(request(`${url}/%2Fbank.sqlite`))).status).toBe(400)
    expect(lookup).not.toHaveBeenCalled()
    expect((await handle(request(url))).status).toBe(404)
    await invoke('assets:importBytes', png)
    const served = await handle(request(url, 'null'))
    expect(served.status).toBe(200)
    expect(served.headers.get('Content-Type')).toBe('image/png')
    expect(served.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(served.headers.get('Access-Control-Allow-Origin')).toBe('null')
    expect(Buffer.from(await served.arrayBuffer())).toEqual(png)
    expect((await handle(request(url, 'http://localhost:5173'))).headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173')
    expect((await handle(request(url, 'https://example.com'))).headers.get('Access-Control-Allow-Origin')).toBeNull()

    const file = assetFilePath(dataDir, EXAMPLE_ASSET_ID, 'image/png')!
    await writeFile(file, Buffer.alloc(png.length, 1))
    expect((await handle(request(url))).status).toBe(404)
    await truncate(file, png.length - 1)
    expect((await handle(request(url))).status).toBe(404)
  })

  it('refuses a symlinked file, shard or assets directory even with valid metadata', async () => {
    const { invoke } = setup()
    await invoke('assets:importBytes', png)
    const handle = createAssetProtocolHandler(dataDir, () => assetInfo)
    const file = assetFilePath(dataDir, EXAMPLE_ASSET_ID, 'image/png')!
    const shard = path.dirname(file)
    const outside = path.join(baseDir, 'outside')
    await mkdir(path.join(outside, EXAMPLE_ASSET_ID.slice(0, 2)), { recursive: true })
    const otherShard = path.join(outside, path.basename(shard))
    const otherFile = path.join(otherShard, path.basename(file))
    await writeFile(otherFile, png)

    await rm(file)
    await symlink(otherFile, file, 'file')
    expect((await handle(request(url))).status).toBe(404)
    await expect(invoke('assets:importBytes', png)).rejects.toThrow(/regular file/)
    await rm(shard, { recursive: true })
    await symlink(otherShard, shard, 'junction')
    expect((await handle(request(url))).status).toBe(404)
    await expect(invoke('assets:importBytes', png)).rejects.toThrow(/asset shard/)
    await rm(shard)
    await rm(path.join(dataDir, 'assets'), { recursive: true })
    await symlink(outside, path.join(dataDir, 'assets'), 'junction')
    expect((await handle(request(url))).status).toBe(404)
    expect(await readFile(otherFile)).toEqual(png)
  })
})

it('reads the supported image-header variants and rejects truncated headers', () => {
  // These minimal headers exercise dimension parsing independently from decoding.
  const jpeg = Buffer.from('ffd8ffe000040000ffc2000b080006001001011100ffd9', 'hex')
  const bmp = Buffer.alloc(58)
  bmp.write('BM')
  bmp.writeUInt32LE(58, 2)
  bmp.writeUInt32LE(54, 10)
  bmp.writeUInt32LE(40, 14)
  bmp.writeInt32LE(1, 18)
  bmp.writeInt32LE(-1, 22)
  bmp.writeUInt16LE(1, 26)
  bmp.writeUInt16LE(24, 28)
  const webp = (kind: string, data: Buffer, tail = Buffer.alloc(0)) => {
    const header = Buffer.alloc(20)
    header.write('RIFF')
    header.write('WEBP', 8)
    header.write(kind, 12)
    header.writeUInt32LE(data.length, 16)
    const bytes = Buffer.concat([header, data, Buffer.alloc(data.length % 2), tail])
    bytes.writeUInt32LE(bytes.length - 8, 4)
    return bytes
  }
  const formats = [
    [png, 'image/png', 160, 106], [gif, 'image/gif', 1, 1], [jpeg, 'image/jpeg', 16, 6], [bmp, 'image/bmp', 1, 1],
    [webp('VP8L', Buffer.from('2f0000000000', 'hex')), 'image/webp', 1, 1],
    [webp('VP8 ', Buffer.from('0000009d012a0400050000', 'hex')), 'image/webp', 4, 5],
    [webp('VP8X', Buffer.from('00000000010000020000', 'hex'), Buffer.alloc(12)), 'image/webp', 2, 3]
  ] as const
  for (const [bytes, mime, width, height] of formats) {
    expect(readImageHeader(bytes)).toEqual({ mime, width, height })
    expect(readImageHeader(bytes.subarray(0, 10))).toBeNull()
  }
})
