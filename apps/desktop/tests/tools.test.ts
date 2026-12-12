import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  candidatePaths,
  detectTool,
  execRunner,
  parseVersion,
  TOOL_SPECS,
  type Runner,
  type ToolEnv
} from '../src/main/tools/detect'

// Running fake executables needs a POSIX shell.
const posix = process.platform !== 'win32'

let tmp: string
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-tools-'))
})
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

/** Write an executable shell script that prints `out` (stdout) and exits with `code`. */
function fakeTool(dir: string, name: string, out: string, code = 0, stderr = ''): string {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  const script = `#!/bin/sh\nprintf '%s\\n' '${out}'\n${stderr ? `printf '%s\\n' '${stderr}' >&2\n` : ''}exit ${code}\n`
  fs.writeFileSync(file, script, { mode: 0o755 })
  return file
}

/** Environment that only sees `pathDirs` and no install locations. */
function env(pathDirs: string[] = [], extra: Partial<ToolEnv> = {}): ToolEnv {
  return {
    platform: process.platform,
    env: { PATH: pathDirs.join(path.delimiter) },
    homedir: tmp,
    candidates: () => [],
    ...extra
  }
}

describe('parseVersion', () => {
  it.each([
    ['libreoffice', 'LibreOffice 24.8.4.2 bb3cfa746ac3d1a0a2aed1b1b0e1a8f1c2d5e9f2', '24.8.4.2'],
    ['libreoffice', 'LibreOfficeDev 25.2.0.0.alpha1 abcdef', '25.2.0.0'],
    ['pandoc', 'pandoc 3.6.4\nFeatures: +server +lua\nScripting engine: Lua 5.4', '3.6.4'],
    ['pandoc', 'pandoc.exe 3.1.11.1\nCompiled with pandoc-types 1.23.1', '3.1.11.1'],
    ['mineru', 'mineru, version 2.5.4', '2.5.4'],
    ['ppstructure', 'paddleocr 3.1.0', '3.1.0'],
    ['ppstructure', 'something 3.0.2 else', '3.0.2']
  ] as const)('%s: %s', (id, output, expected) => {
    expect(parseVersion(TOOL_SPECS[id], output)).toBe(expected)
  })

  it('returns null when there is no version', () => {
    expect(parseVersion(TOOL_SPECS.pandoc, 'usage: pandoc [options]')).toBeNull()
  })
})

describe('candidatePaths (no hard-coded platform paths outside this table)', () => {
  it('macOS looks in the LibreOffice app bundle and Homebrew', () => {
    const te: ToolEnv = { platform: 'darwin', env: {}, homedir: '/Users/t' }
    expect(candidatePaths('libreoffice', te)).toContain('/Applications/LibreOffice.app/Contents/MacOS/soffice')
    expect(candidatePaths('pandoc', te)).toContain('/opt/homebrew/bin/pandoc')
    expect(candidatePaths('mineru', te)).toContain('/Users/t/.local/bin/mineru')
  })

  it('Windows builds locations from environment variables', () => {
    const te: ToolEnv = {
      platform: 'win32',
      env: { ProgramFiles: 'D:\\PF', LOCALAPPDATA: 'D:\\Users\\t\\AppData\\Local' },
      homedir: 'D:\\Users\\t'
    }
    expect(candidatePaths('libreoffice', te)[0]).toBe('D:\\PF\\LibreOffice\\program\\soffice.com')
    expect(candidatePaths('pandoc', te)).toContain('D:\\Users\\t\\AppData\\Local\\Pandoc\\pandoc.exe')
    expect(candidatePaths('mineru', te)).toContain('D:\\Users\\t\\miniconda3\\envs\\mineru\\Scripts\\mineru.exe')
  })
})

describe('detectTool', () => {
  it('does not look up candidates when detection was already cancelled', async () => {
    const controller = new AbortController()
    const candidates = vi.fn(() => [])
    const run = vi.fn<Runner>()
    controller.abort()
    await expect(detectTool(TOOL_SPECS.pandoc, null, env([], { candidates, run }), controller.signal))
      .rejects.toBe(controller.signal.reason)
    expect(candidates).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('skips the version-file fallback when a runner returns after cancellation', async () => {
    const controller = new AbortController()
    const versionFiles = vi.fn(() => [])
    const run = vi.fn<Runner>(async () => {
      controller.abort()
      return { code: 0, error: null, stdout: '', stderr: '' }
    })
    const spec = { ...TOOL_SPECS.libreoffice, versionFiles }
    await expect(detectTool(spec, process.execPath, env([], { run }), controller.signal))
      .rejects.toBe(controller.signal.reason)
    expect(run).toHaveBeenCalledWith(process.execPath, spec.versionArgs, spec.timeoutMs, controller.signal)
    expect(versionFiles).not.toHaveBeenCalled()
  })

  it('not found: nothing in PATH or install locations', async () => {
    const res = await detectTool(TOOL_SPECS.pandoc, null, env([path.join(tmp, 'empty')]))
    expect(res).toMatchObject({ status: 'not_found', path: null, source: 'auto', version: null })
    expect(res.message).toContain('未找到')
  })

  it.runIf(posix)('auto: finds the tool in PATH and parses the version', async () => {
    const bin = path.join(tmp, 'bin')
    const file = fakeTool(bin, 'pandoc', 'pandoc 3.6.4')
    const res = await detectTool(TOOL_SPECS.pandoc, null, env([path.join(tmp, 'nothing'), bin]))
    expect(res).toMatchObject({ status: 'ok', path: file, source: 'auto', version: '3.6.4' })
  })

  it.runIf(posix)('auto: falls back to install locations', async () => {
    const file = fakeTool(path.join(tmp, 'opt'), 'mineru', 'mineru, version 2.5.4')
    const res = await detectTool(TOOL_SPECS.mineru, null, env([], { candidates: () => ['/no/such', file] }))
    expect(res).toMatchObject({ status: 'ok', path: file, version: '2.5.4' })
  })

  it.runIf(posix)('manual path wins over PATH', async () => {
    const inPath = fakeTool(path.join(tmp, 'bin'), 'soffice', 'LibreOffice 7.0.0.1 x')
    const manual = fakeTool(path.join(tmp, 'custom'), 'soffice', 'LibreOffice 24.8.4.2 abc')
    const res = await detectTool(TOOL_SPECS.libreoffice, manual, env([path.dirname(inPath)]))
    expect(res).toMatchObject({ status: 'ok', source: 'manual', path: manual, version: '24.8.4.2' })
  })

  it('manual path that does not exist: not found, no fallback to auto', async () => {
    const res = await detectTool(TOOL_SPECS.pandoc, path.join(tmp, 'gone', 'pandoc'), env())
    expect(res).toMatchObject({ status: 'not_found', source: 'manual' })
    expect(res.message).toContain('不存在')
  })

  it.runIf(posix)('manual path to a non-executable file is an error', async () => {
    const file = path.join(tmp, 'pandoc.txt')
    fs.writeFileSync(file, 'not a program', { mode: 0o644 })
    const res = await detectTool(TOOL_SPECS.pandoc, file, env())
    expect(res.status).toBe('error')
  })

  it.runIf(posix)('macOS app bundle maps to the executable inside', async () => {
    const app = path.join(tmp, 'LibreOffice.app')
    const inner = fakeTool(path.join(app, 'Contents', 'MacOS'), 'soffice', 'LibreOffice 24.2.1.2 x')
    const res = await detectTool(TOOL_SPECS.libreoffice, app, env([], { platform: 'darwin' }))
    expect(res).toMatchObject({ status: 'ok', path: inner, version: '24.2.1.2' })
  })

  it.runIf(posix)('non-zero exit is "运行出错" with stderr', async () => {
    const file = fakeTool(path.join(tmp, 'bin'), 'mineru', '', 1, 'ModuleNotFoundError: torch')
    const res = await detectTool(TOOL_SPECS.mineru, file, env())
    expect(res.status).toBe('error')
    expect(res.message).toContain('退出码 1')
    expect(res.message).toContain('ModuleNotFoundError')
  })

  it.runIf(posix)('runs but prints no version: ok with null version', async () => {
    const file = fakeTool(path.join(tmp, 'bin'), 'soffice', '')
    const res = await detectTool(TOOL_SPECS.libreoffice, file, env())
    expect(res).toMatchObject({ status: 'ok', version: null })
  })

  it.runIf(posix)('no version printed: falls back to LibreOffice version.ini / versionrc', async () => {
    const program = path.join(tmp, 'LibreOffice', 'program')
    const exe = fakeTool(program, 'soffice', '')
    fs.writeFileSync(
      path.join(program, 'version.ini'),
      '[Version]\r\nAllLanguages=en-US\r\nbuildid=abc123\r\nMsiProductVersion=24.8.4.2\r\n'
    )
    expect(await detectTool(TOOL_SPECS.libreoffice, exe, env())).toMatchObject({
      status: 'ok',
      version: '24.8.4.2',
      message: '可用，版本 24.8.4.2'
    })

    // macOS layout: Contents/MacOS/soffice + Contents/Resources/versionrc
    const macos = path.join(tmp, 'LO.app', 'Contents', 'MacOS')
    const macExe = fakeTool(macos, 'soffice', '')
    fs.mkdirSync(path.join(tmp, 'LO.app', 'Contents', 'Resources'))
    fs.writeFileSync(path.join(tmp, 'LO.app', 'Contents', 'Resources', 'versionrc'), '[Version]\nProductVersion=7.6.4\n')
    expect((await detectTool(TOOL_SPECS.libreoffice, macExe, env())).version).toBe('7.6.4')
  })

  it.runIf(posix)('found but no version anywhere: still usable, "版本未知"', async () => {
    const exe = fakeTool(path.join(tmp, 'p'), 'soffice', '')
    expect(await detectTool(TOOL_SPECS.libreoffice, exe, env())).toMatchObject({
      status: 'ok',
      version: null,
      message: '已找到，版本未知'
    })
  })

  it.runIf(posix)('Windows: a manually chosen soffice.exe uses soffice.com next to it', async () => {
    const program = path.join(tmp, 'win', 'program')
    const exe = fakeTool(program, 'soffice.exe', '')
    const com = fakeTool(program, 'soffice.com', 'LibreOffice 24.8.4.2 abc')
    const res = await detectTool(TOOL_SPECS.libreoffice, exe, env([], { platform: 'win32' }))
    expect(res).toMatchObject({ status: 'ok', path: com, version: '24.8.4.2' })
  })

  it.runIf(posix)('PP-StructureV3 needs PaddleOCR 3.x', async () => {
    const file = fakeTool(path.join(tmp, 'bin'), 'paddleocr', 'paddleocr 2.7.0')
    const res = await detectTool(TOOL_SPECS.ppstructure, file, env())
    expect(res).toMatchObject({ status: 'error', version: '2.7.0' })
  })

  it.runIf(posix)('timeouts and spawn errors are reported as errors', async () => {
    const file = fakeTool(path.join(tmp, 'bin'), 'pandoc', 'pandoc 3.6.4')
    const timeout: Runner = async () => ({ code: null, stdout: '', stderr: '', error: 'TIMEOUT' })
    expect(await detectTool(TOOL_SPECS.pandoc, file, env([], { run: timeout }))).toMatchObject({
      status: 'error'
    })
    const enoent: Runner = async () => ({ code: null, stdout: '', stderr: '', error: 'ENOENT' })
    expect(await detectTool(TOOL_SPECS.pandoc, file, env([], { run: enoent }))).toMatchObject({
      status: 'not_found'
    })
  })
})

describe('execRunner cancellation', () => {
  it('terminates an already running version process and rejects with the cancellation reason', async () => {
    const controller = new AbortController()
    const started = path.join(tmp, 'started')
    const running = execRunner(process.execPath, [
      '-e', "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)", started
    ], 30_000, controller.signal)
    let pid = 0
    try {
      await vi.waitFor(() => {
        pid = Number(fs.readFileSync(started, 'utf8'))
        expect(pid).toBeGreaterThan(0)
      })
    } finally {
      controller.abort(new Error('stop probing'))
      await expect(running).rejects.toBe(controller.signal.reason)
    }
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(/ESRCH/))
  })
})
