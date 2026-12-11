import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { DATA_DIR_ENV, resolveDataDir } from '../src/main/dataDir'
import { openDatabase } from '../src/main/db/connection'
import { createHandlers } from '../src/main/handlers'
import { createTaskQueue } from '../src/main/tasks'
import { createSenderGuard } from '../src/main/ipc/sender'
import { createNavigationGuard, isAllowedExternalUrl } from '../src/main/window/navigation'
import { IPC_CHANNELS } from '../src/shared/ipc'

describe('resolveDataDir', () => {
  const userDataPath = path.join(path.sep, 'users', 'someone', 'AppData', 'MathBank')

  it('uses userData/data when packaged', () => {
    expect(resolveDataDir({ userDataPath, isPackaged: true, env: {} })).toBe(
      path.join(userDataPath, 'data')
    )
  })

  it('uses userData/data-dev when unpackaged (dev, smoke)', () => {
    expect(resolveDataDir({ userDataPath, isPackaged: false, env: {} })).toBe(
      path.join(userDataPath, 'data-dev')
    )
  })

  it('lets MATHBANK_DATA_DIR win in both modes (resolved to absolute)', () => {
    const custom = path.join(path.sep, 'tmp', 'mb-test')
    for (const isPackaged of [true, false]) {
      expect(resolveDataDir({ userDataPath, isPackaged, env: { [DATA_DIR_ENV]: custom } })).toBe(
        path.resolve(custom)
      )
    }
    expect(
      resolveDataDir({ userDataPath, isPackaged: true, env: { [DATA_DIR_ENV]: 'relative/dir' } })
    ).toBe(path.resolve('relative/dir'))
  })

  it('ignores an empty override', () => {
    expect(resolveDataDir({ userDataPath, isPackaged: true, env: { [DATA_DIR_ENV]: '  ' } })).toBe(
      path.join(userDataPath, 'data')
    )
  })
})

describe('main handlers', () => {
  const db = openDatabase(':memory:')
  const ctx = {
    appVersion: '0.1.0',
    platform: 'win32',
    dataDir: '/x/data',
    db,
    tasks: createTaskQueue({ db, dataDir: '/x/data' })
  }
  afterAll(() => ctx.db.close())

  it('implements every channel of the contract', () => {
    expect(Object.keys(createHandlers(ctx)).sort()).toEqual([...IPC_CHANNELS].sort())
  })

  it('app:getInfo returns version, platform and dataDir from the context', async () => {
    const def = createHandlers(ctx)['app:getInfo']
    expect(await def.handle(...def.parseArgs([]))).toEqual({
      version: '0.1.0',
      platform: 'win32',
      dataDir: '/x/data'
    })
  })
})

describe('createSenderGuard', () => {
  const indexHtmlPath = path.resolve('out', 'renderer', 'index.html')
  const indexUrl = pathToFileURL(indexHtmlPath).href
  const frame = (url: string | null) => ({ senderFrame: url === null ? null : { url } })

  it('accepts the built renderer page (ignoring hash and query)', () => {
    const guard = createSenderGuard({ indexHtmlPath })
    expect(guard(frame(indexUrl))).toBe(true)
    expect(guard(frame(`${indexUrl}#/settings`))).toBe(true)
    expect(guard(frame(`${indexUrl}?x=1`))).toBe(true)
  })

  it('rejects other files, other origins and missing frames', () => {
    const guard = createSenderGuard({ indexHtmlPath })
    expect(guard(frame(pathToFileURL(path.resolve('evil.html')).href))).toBe(false)
    expect(guard(frame('http://localhost:5173/'))).toBe(false)
    expect(guard(frame('https://example.com/'))).toBe(false)
    expect(guard(frame('not a url'))).toBe(false)
    expect(guard(frame(null))).toBe(false)
  })

  it('accepts the dev server origin only when a dev URL is given', () => {
    const guard = createSenderGuard({ indexHtmlPath, devUrl: 'http://localhost:5173/' })
    expect(guard(frame('http://localhost:5173/'))).toBe(true)
    expect(guard(frame('http://localhost:5173/src/main.tsx'))).toBe(true)
    expect(guard(frame('http://localhost:5174/'))).toBe(false)
    expect(guard(frame(indexUrl))).toBe(true)
  })
})

describe('navigation guard', () => {
  it('blocks in-window navigation and opens nothing by default', () => {
    const openExternal = vi.fn()
    const guard = createNavigationGuard({ openExternal })
    const event = { url: 'https://example.com/', preventDefault: vi.fn() }

    guard.onWillNavigate(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(guard.windowOpenHandler({ url: 'https://example.com/' })).toEqual({ action: 'deny' })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('opens allowlisted https origins in the system browser, still denying the window', () => {
    const openExternal = vi.fn()
    const guard = createNavigationGuard({ openExternal, allowlist: ['https://docs.example.com'] })

    expect(guard.windowOpenHandler({ url: 'https://docs.example.com/a' })).toEqual({
      action: 'deny'
    })
    expect(openExternal).toHaveBeenCalledWith('https://docs.example.com/a')
  })

  it('only allows https URLs on the allowlist', () => {
    const allow = ['https://docs.example.com']
    expect(isAllowedExternalUrl('https://docs.example.com/x', allow)).toBe(true)
    expect(isAllowedExternalUrl('http://docs.example.com/x', allow)).toBe(false)
    expect(isAllowedExternalUrl('https://evil.example.com/', allow)).toBe(false)
    expect(isAllowedExternalUrl('file:///etc/passwd', allow)).toBe(false)
    expect(isAllowedExternalUrl('garbage', allow)).toBe(false)
  })
})
