import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openAppDatabase, type Database } from '../src/main/db'
import { createSettingsHandlers } from '../src/main/handlers/settings'
import { IpcValidationError } from '../src/main/ipc/register'
import { KeyStore, KeyStorageUnavailableError, maskKey, redactSecrets } from '../src/main/secrets/keyStore'
import { SettingsService } from '../src/main/settings/service'
import { SETTING_KEYS } from '../src/main/settings/store'
import { createTaskQueue } from '../src/main/tasks'
import { TOOL_SPECS, type Runner, type RunResult } from '../src/main/tools/detect'
import type { SettingsIpc } from '../src/shared/ipc/settings'
import { applyLlmPreset, DEFAULT_LLM_CONFIG, LLM_PRESETS } from '../src/shared/llmPresets'
import {
  createTestCipher,
  filesContaining,
  okBody,
  startFakeLlmServer,
  type FakeReply,
  type RecordedRequest
} from './helpers/settings'

// Fake keys for the local fake server; not real credentials.
const GENERAL_KEY = 'sk-fake-PLAINTEXT-general-4f2a9c'
const VISION_KEY = 'sk-fake-PLAINTEXT-vision-77e1b0'
const IMAGE_KEY = 'sk-fake-PLAINTEXT-image-0c3d55'
const ALL_KEYS = [GENERAL_KEY, VISION_KEY, IMAGE_KEY]

type Channel = keyof SettingsIpc

let root: string
let dataDir: string
let secretsFile: string
let db: Database
let cipher: ReturnType<typeof createTestCipher>
let server: Awaited<ReturnType<typeof startFakeLlmServer>> | undefined
let reply: (req: RecordedRequest) => FakeReply

function openHandlers() {
  db = openAppDatabase(dataDir).db
  const ctx = {
    appVersion: '0.0.0',
    platform: process.platform,
    dataDir,
    db,
    tasks: createTaskQueue({ db, dataDir })
  }
  const opened: string[] = []
  const handlers = createSettingsHandlers(ctx, (c) =>
    new SettingsService({
      db: c.db,
      dataDir: c.dataDir,
      keyStore: new KeyStore(secretsFile, cipher),
      toolEnv: { platform: process.platform, env: { PATH: '' }, homedir: root, candidates: () => [] },
      transport: { sleep: async () => {} },
      chooseFile: async () => null,
      openPath: async (dir) => void opened.push(dir)
    })
  )
  /** Run like registerIpcHandlers does: parseArgs on raw input, then handle. */
  async function call<C extends Channel>(channel: C, ...raw: unknown[]): Promise<SettingsIpc[C]['result']> {
    const def = handlers[channel] as unknown as {
      parseArgs: (r: readonly unknown[]) => unknown[]
      handle: (...a: unknown[]) => unknown
    }
    return (await def.handle(...def.parseArgs(raw))) as SettingsIpc[C]['result']
  }
  return { call, opened }
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-settings-'))
  dataDir = path.join(root, 'userData', 'data')
  secretsFile = path.join(root, 'userData', 'secrets', 'api-keys.json')
  cipher = createTestCipher()
  reply = (req) =>
    req.authorization === `Bearer ${GENERAL_KEY}` || req.authorization === `Bearer ${VISION_KEY}`
      ? { status: 200, body: okBody('OK') }
      : { status: 401, body: { error: { message: `invalid key ${req.authorization ?? ''}` } } }
  server = await startFakeLlmServer((req) => reply(req))
})

afterEach(async () => {
  if (db?.isOpen) db.close()
  await server?.close()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('settings: defaults', () => {
  it('starts with TokenHub + GLM-5.4 defaults, no keys, unconfigured', async () => {
    const { call } = openHandlers()
    const view = await call('settings:getLlm')
    expect(view.config).toEqual(DEFAULT_LLM_CONFIG)
    expect(view.config).toMatchObject({
      preset: 'tokenhub',
      baseUrl: 'https://tokenhub.tencentmaas.com/v1',
      textModel: 'glm-5.4',
      visionModel: 'glm-5.4',
      temperature: 0,
      reasoningEffort: 'low',
      maxRetries: 2
    })
    expect(view.keys.general).toEqual({ status: 'unset', masked: null })
    expect(view.keyStorageAvailable).toBe(true)
    expect(view.status.state).toBe('unconfigured')
    expect(view.status.message).toContain('API Key')
    expect(await call('settings:getTheme')).toBe('light')
    expect(await call('settings:getPdfEngine')).toBe('mineru')
    expect((await call('settings:getTools')).map((t) => [t.id, t.check])).toEqual([
      ['libreoffice', null],
      ['pandoc', null],
      ['mineru', null],
      ['ppstructure', null]
    ])
  })

  it('presets: recommended values never touch keys; custom keeps its endpoint', () => {
    const custom = applyLlmPreset({ ...DEFAULT_LLM_CONFIG, baseUrl: 'https://x.example/v1', textModel: 'a' }, 'custom')
    expect(custom).toMatchObject({ preset: 'custom', baseUrl: 'https://x.example/v1', textModel: 'glm-5.4' })
    const zhipu = applyLlmPreset(DEFAULT_LLM_CONFIG, 'zhipu')
    expect(zhipu.baseUrl).toBe(LLM_PRESETS.zhipu.baseUrl)
    expect(Object.keys(zhipu)).not.toContain('apiKey')
  })
})

describe('settings: API keys never stored or returned in plain text', () => {
  it('saves keys encrypted outside the data dir; DB, data dir, logs and IPC results have no plain key', async () => {
    const logged: string[] = []
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')))
    )
    try {
      const { call } = openHandlers()
      const results: unknown[] = []
      results.push(
        await call('settings:saveLlm', {
          config: { preset: 'custom', baseUrl: server!.baseUrl, visionBaseUrl: server!.baseUrl, imageEditModel: 'img-1' },
          keys: { general: GENERAL_KEY, vision: VISION_KEY, imageEdit: IMAGE_KEY }
        })
      )
      results.push(await call('settings:getLlm'))
      results.push(await call('settings:testLlm'))
      results.push(await call('settings:listLlmCalls'))
      // A failing call whose server error echoes the key.
      reply = (req) => ({ status: 401, body: { error: { message: `bad key ${req.authorization ?? ''}` } } })
      results.push(await call('settings:testLlm'))
      results.push(await call('settings:listLlmCalls'))
      results.push(await call('settings:getLlm'))

      const view = results[1] as SettingsIpc['settings:getLlm']['result']
      expect(view.keys.general).toEqual({ status: 'set', masked: maskKey(GENERAL_KEY) })
      expect(view.keys.general.masked).toBe(`••••••••${GENERAL_KEY.slice(-4)}`)
      expect(view.keys.vision.status).toBe('set')
      expect(view.keys.imageEdit.status).toBe('set')

      // Make sure WAL content is on disk too, then close.
      db.exec('PRAGMA wal_checkpoint(PASSIVE)')
      const walFiles = filesContaining([dataDir], 'img-1')
      expect(walFiles.length).toBeGreaterThan(0) // sanity: the grep does see DB content
      db.close()

      for (const key of ALL_KEYS) {
        expect(filesContaining([dataDir], key)).toEqual([])
        expect(filesContaining([secretsFile], key)).toEqual([])
        expect(JSON.stringify(results)).not.toContain(key)
        expect(logged.join('\n')).not.toContain(key)
      }
      expect(path.relative(dataDir, secretsFile).startsWith('..')).toBe(true)
      expect(fs.existsSync(secretsFile)).toBe(true)
      if (process.platform !== 'win32') expect(fs.statSync(secretsFile).mode & 0o777).toBe(0o600)
    } finally {
      for (const s of spies) s.mockRestore()
    }
  })

  it('refuses to save keys when the OS cannot encrypt, and writes nothing', async () => {
    cipher.available = false
    const { call } = openHandlers()
    await expect(
      call('settings:saveLlm', { config: { textModel: 'changed' }, keys: { general: GENERAL_KEY } })
    ).rejects.toBeInstanceOf(KeyStorageUnavailableError)
    expect(fs.existsSync(secretsFile)).toBe(false)
    const view = await call('settings:getLlm')
    expect(view.config.textModel).toBe('glm-5.4')
    expect(view.keyStorageAvailable).toBe(false)
  })

  it('clears a key with null; a key from another machine shows as unreadable', async () => {
    const { call } = openHandlers()
    await call('settings:saveLlm', { keys: { general: GENERAL_KEY, vision: VISION_KEY } })
    const cleared = await call('settings:saveLlm', { keys: { vision: null } })
    expect(cleared.keys.vision).toEqual({ status: 'unset', masked: null })
    expect(cleared.keys.general.status).toBe('set')
    db.close()

    cipher = createTestCipher() // different OS key, e.g. file copied to another computer
    const again = openHandlers()
    const view = await again.call('settings:getLlm')
    expect(view.keys.general).toEqual({ status: 'unreadable', masked: null })
    expect(view.status.state).toBe('unconfigured')
    expect(view.status.message).toContain('无法读取')
  })

  it('an unreadable vision or image key is an error, never a silent fallback to the general key', async () => {
    const { call } = openHandlers()
    await call('settings:saveLlm', {
      config: { preset: 'custom', baseUrl: server!.baseUrl },
      keys: { general: GENERAL_KEY, vision: VISION_KEY, imageEdit: IMAGE_KEY }
    })
    db.close()
    // Corrupt the stored vision and image keys only (e.g. partly restored file).
    const file = JSON.parse(fs.readFileSync(secretsFile, 'utf8')) as { keys: Record<string, string> }
    file.keys['vision'] = Buffer.from('garbage-not-ciphertext').toString('base64')
    file.keys['imageEdit'] = Buffer.from('garbage-not-ciphertext').toString('base64')
    fs.writeFileSync(secretsFile, JSON.stringify(file))

    const again = openHandlers()
    const view = await again.call('settings:getLlm')
    expect(view.keys.vision.status).toBe('unreadable')
    expect(view.keys.general.status).toBe('set')
    expect(view.status.state).toBe('unconfigured')
    expect(view.status.message).toContain('视觉 Key 无法读取，请重新填写')
    expect(view.status.message).toContain('图片重画 Key 无法读取')

    const result = await again.call('settings:testLlm')
    expect(result.text.ok).toBe(true)
    expect(result.vision).toMatchObject({ ok: false, errorKind: 'not_configured' })
    expect(result.vision.message).toContain('视觉 Key 无法读取，请重新填写')
    // Only the text probe went out, with the general key.
    expect(server!.requests.map((r) => r.authorization)).toEqual([`Bearer ${GENERAL_KEY}`])

    // Clearing the vision key (left empty) brings back the documented fallback.
    const cleared = await again.call('settings:saveLlm', { keys: { vision: null } })
    expect(cleared.keys.vision.status).toBe('unset')
    expect((await again.call('settings:testLlm')).vision.ok).toBe(true)
  })

  it('redactSecrets and maskKey', () => {
    expect(redactSecrets(`a ${GENERAL_KEY} b ${GENERAL_KEY}`, [GENERAL_KEY])).toBe('a *** b ***')
    expect(maskKey('short')).toBe('••••••••')
  })
})

describe('settings: test connection and call log', () => {
  it('tests text and vision models with the right endpoint, model and key; logs both calls', async () => {
    const { call } = openHandlers()
    const visionServer = await startFakeLlmServer(() => ({ status: 200, body: okBody('Red') }))
    try {
      await call('settings:saveLlm', {
        config: {
          preset: 'custom',
          baseUrl: server!.baseUrl,
          visionBaseUrl: visionServer.baseUrl,
          textModel: 'text-m',
          visionModel: 'vision-m',
          reasoningEffort: ''
        },
        keys: { general: GENERAL_KEY, vision: VISION_KEY }
      })
      expect((await call('settings:getLlm')).status.state).toBe('untested')

      const result = await call('settings:testLlm')
      expect(result.text).toMatchObject({ ok: true, model: 'text-m', message: '连接成功', errorKind: null })
      expect(result.vision).toMatchObject({ ok: true, model: 'vision-m' })

      expect(server!.requests).toHaveLength(1)
      expect(server!.requests[0]!.authorization).toBe(`Bearer ${GENERAL_KEY}`)
      expect(server!.requests[0]!.body['model']).toBe('text-m')
      expect(server!.requests[0]!.body).not.toHaveProperty('reasoning_effort')
      const visionReq = visionServer.requests[0]!
      expect(visionReq.authorization).toBe(`Bearer ${VISION_KEY}`)
      expect(JSON.stringify(visionReq.body['messages'])).toContain('data:image/png;base64,')

      const view = await call('settings:getLlm')
      expect(view.status).toMatchObject({ state: 'ready', lastTest: result })

      const calls = await call('settings:listLlmCalls', 10)
      expect(calls).toHaveLength(2)
      expect(calls.map((c) => c.purpose).sort()).toEqual(['test-text', 'test-vision'])
      expect(calls[0]).toMatchObject({
        status: 'ok',
        responseModel: 'glm-5.4-20261201',
        promptTokens: 7,
        totalTokens: 8,
        attempts: 1,
        service: expect.stringMatching(/^127\.0\.0\.1:\d+$/)
      })
    } finally {
      await visionServer.close()
    }
  })

  it('vision endpoint and key fall back to the general ones', async () => {
    const { call } = openHandlers()
    await call('settings:saveLlm', { config: { preset: 'custom', baseUrl: server!.baseUrl }, keys: { general: GENERAL_KEY } })
    const result = await call('settings:testLlm')
    expect(result.vision.ok).toBe(true)
    expect(server!.requests.map((r) => r.authorization)).toEqual([`Bearer ${GENERAL_KEY}`, `Bearer ${GENERAL_KEY}`])
  })

  it('reports failures with a reason and logs unknown usage as null', async () => {
    const { call } = openHandlers()
    reply = (req) =>
      Array.isArray(req.body['messages']) && JSON.stringify(req.body['messages']).includes('image_url')
        ? { status: 404, body: { error: { message: 'model vision-x does not exist' } } }
        : { status: 200, body: okBody('OK', null) }
    await call('settings:saveLlm', { config: { preset: 'custom', baseUrl: server!.baseUrl }, keys: { general: GENERAL_KEY } })
    const result = await call('settings:testLlm')
    expect(result.text.ok).toBe(true)
    expect(result.vision).toMatchObject({ ok: false, errorKind: 'not_found', httpStatus: 404 })
    const status = (await call('settings:getLlm')).status
    expect(status.state).toBe('failed')
    expect(status.message).toContain('视觉模型')
    const calls = await call('settings:listLlmCalls')
    const text = calls.find((c) => c.purpose === 'test-text')!
    expect(text).toMatchObject({ promptTokens: null, completionTokens: null, totalTokens: null })
    const vision = calls.find((c) => c.purpose === 'test-vision')!
    expect(vision).toMatchObject({ status: 'error', errorKind: 'not_found', httpStatus: 404 })
  })

  it('does not send anything when not configured', async () => {
    const { call } = openHandlers()
    const result = await call('settings:testLlm')
    expect(result.text).toMatchObject({ ok: false, errorKind: 'not_configured' })
    expect(server!.requests).toHaveLength(0)
    expect(await call('settings:listLlmCalls')).toEqual([])
  })

  it('saving changes resets the status to untested', async () => {
    const { call } = openHandlers()
    await call('settings:saveLlm', { config: { preset: 'custom', baseUrl: server!.baseUrl }, keys: { general: GENERAL_KEY } })
    await call('settings:testLlm')
    expect((await call('settings:getLlm')).status.state).toBe('ready')
    expect((await call('settings:saveLlm', {})).status.state).toBe('ready') // nothing changed
    expect((await call('settings:saveLlm', { config: { temperature: 0.5 } })).status.state).toBe('untested')
  })
})

describe('settings: persistence across restart', () => {
  it('settings, keys (masked), tool paths and test status survive closing and reopening', async () => {
    const first = openHandlers()
    const toolFile = path.join(root, 'tools', 'pandoc')
    await first.call('settings:saveLlm', {
      config: {
        preset: 'custom',
        baseUrl: server!.baseUrl,
        textModel: 'glm-5.4',
        visionModel: 'glm-5.4v',
        temperature: 0.2,
        reasoningEffort: 'high',
        imageEditModel: 'img-model',
        imageEditBaseUrl: 'https://img.example/v1',
        timeoutSec: 90,
        maxRetries: 1,
        concurrency: 3
      },
      keys: { general: GENERAL_KEY, imageEdit: IMAGE_KEY }
    })
    await first.call('settings:testLlm')
    await first.call('settings:setTheme', 'dark')
    await first.call('settings:setPdfEngine', 'ppstructure')
    const tool = await first.call('settings:setToolPath', 'pandoc', toolFile)
    expect(tool).toMatchObject({ manualPath: toolFile, check: { status: 'not_found', source: 'manual' } })
    const before = {
      llm: await first.call('settings:getLlm'),
      tools: await first.call('settings:getTools'),
      calls: await first.call('settings:listLlmCalls')
    }
    db.close()

    const second = openHandlers() // new connection, new KeyStore instance (cold cache)
    const after = {
      llm: await second.call('settings:getLlm'),
      tools: await second.call('settings:getTools'),
      calls: await second.call('settings:listLlmCalls')
    }
    expect(after).toEqual(before)
    expect(after.llm.config).toMatchObject({ temperature: 0.2, reasoningEffort: 'high', concurrency: 3 })
    expect(after.llm.keys.general.masked).toBe(maskKey(GENERAL_KEY))
    expect(after.llm.status.state).toBe('ready')
    expect(await second.call('settings:getTheme')).toBe('dark')
    expect(await second.call('settings:getPdfEngine')).toBe('ppstructure')

    // The stored key still works after the restart.
    const result = await second.call('settings:testLlm')
    expect(result.text.ok).toBe(true)
    expect(server!.requests.at(-1)!.authorization).toBe(`Bearer ${GENERAL_KEY}`)

    // Back to auto-detect.
    const auto = await second.call('settings:setToolPath', 'pandoc', null)
    expect(auto).toMatchObject({ manualPath: null, check: { source: 'auto', status: 'not_found' } })
  })
})

describe('settings: other commands', () => {
  it('detectTools stores results; openDataDir opens the data directory', async () => {
    const { call, opened } = openHandlers()
    const tools = await call('settings:detectTools')
    expect(tools.every((t) => t.check?.status === 'not_found')).toBe(true)
    const one = await call('settings:detectTools', 'mineru')
    expect(one.find((t) => t.id === 'mineru')?.check).not.toBeNull()
    expect(await call('settings:chooseToolPath', 'pandoc')).toBeNull()
    await call('settings:openDataDir')
    expect(opened).toEqual([dataDir])
  })

  it('preserves stored tool checks when a parallel detection is cancelled', async () => {
    db = openAppDatabase(dataDir).db
    let finishProbe!: (result: RunResult) => void
    const pending = new Promise<RunResult>((resolve) => { finishProbe = resolve })
    const success: RunResult = { code: 0, error: null, stdout: 'version 2.0.0', stderr: '' }
    const run = vi.fn<Runner>(async (_file, _args, timeout, signal) => {
      if (!signal) return { ...success, stdout: 'version 1.0.0' }
      return timeout === TOOL_SPECS.pandoc.timeoutMs ? pending : success
    })
    const settings = new SettingsService({
      db, dataDir, keyStore: new KeyStore(secretsFile, cipher),
      toolEnv: { platform: process.platform, env: { PATH: '' }, homedir: root, candidates: () => [], run }
    })
    settings.store.set(SETTING_KEYS.toolPath('libreoffice'), process.execPath)
    settings.store.set(SETTING_KEYS.toolPath('pandoc'), process.execPath)
    const saved = await settings.detectTools()
    const controller = new AbortController()
    const checking = settings.detectTools(undefined, controller.signal)
    await new Promise((resolve) => setImmediate(resolve))
    expect(run).toHaveBeenCalledWith(process.execPath, ['--version'], TOOL_SPECS.pandoc.timeoutMs, controller.signal)
    expect(settings.getTools()).toEqual(saved)

    controller.abort()
    finishProbe(success)
    await expect(checking).rejects.toBe(controller.signal.reason)
    expect(settings.getTools()).toEqual(saved)
  })
})

describe('settings: input validation', () => {
  it.each([
    ['settings:saveLlm', []],
    ['settings:saveLlm', ['x']],
    ['settings:saveLlm', [{ other: 1 }]],
    ['settings:saveLlm', [{ config: { apiKey: 'x' } }]],
    ['settings:saveLlm', [{ config: { temperature: 3 } }]],
    ['settings:saveLlm', [{ config: { temperature: '0' } }]],
    ['settings:saveLlm', [{ config: { maxRetries: 1.5 } }]],
    ['settings:saveLlm', [{ config: { preset: 'openai' } }]],
    ['settings:saveLlm', [{ config: { baseUrl: 'javascript:alert(1)' } }]],
    ['settings:saveLlm', [{ config: { baseUrl: 'https://user:pw@x.example/v1' } }]],
    ['settings:saveLlm', [{ config: { baseUrl: 'http://api.example.com/v1' } }]],
    ['settings:saveLlm', [{ config: { visionBaseUrl: 'http://10.0.0.2/v1' } }]],
    ['settings:saveLlm', [{ config: { textModel: 'a\nb' } }]],
    ['settings:saveLlm', [{ keys: { general: 'has space' } }]],
    ['settings:saveLlm', [{ keys: { general: '' } }]],
    ['settings:saveLlm', [{ keys: { other: 'k' } }]],
    ['settings:listLlmCalls', [0]],
    ['settings:listLlmCalls', [10_000]],
    ['settings:detectTools', ['word']],
    ['settings:setToolPath', ['pandoc', 'relative/pandoc']],
    ['settings:setToolPath', ['pandoc']],
    ['settings:setTheme', ['blue']],
    ['settings:setPdfEngine', ['glm']],
    ['settings:getTheme', [1]]
  ] as [Channel, unknown[]][])('%s %j is rejected', async (channel, raw) => {
    const { call } = openHandlers()
    await expect(call(channel, ...raw)).rejects.toBeInstanceOf(IpcValidationError)
  })

  it('plain http is only accepted for this machine, with a Chinese hint otherwise', async () => {
    const { call } = openHandlers()
    await expect(call('settings:saveLlm', { config: { baseUrl: 'http://api.example.com/v1' } })).rejects.toThrow(
      /非本机地址必须用 https/
    )
    const ok = await call('settings:saveLlm', { config: { baseUrl: 'http://localhost:11434/v1' } })
    expect(ok.config.baseUrl).toBe('http://localhost:11434/v1')
  })

  it('validation errors never echo a key', async () => {
    const { call } = openHandlers()
    const bad = 'sk-fake PLAINTEXT with-space'
    await expect(call('settings:saveLlm', { keys: { general: bad } })).rejects.toThrow(/printable ASCII/)
    try {
      await call('settings:saveLlm', { keys: { general: bad } })
    } catch (err) {
      expect(String(err)).not.toContain('PLAINTEXT')
    }
  })
})
