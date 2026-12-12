import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { ToolCheck, ToolId } from '../../shared/ipc/settings'

/**
 * External tool detection (design §5): LibreOffice, Pandoc, MinerU and the
 * optional PP-StructureV3 (PaddleOCR CLI). A manual path wins; otherwise PATH
 * is searched, then common install locations for the current platform. The
 * found executable is run with a version flag (no shell) and the version parsed.
 *
 * No platform path is hard-coded outside `candidatePaths`; everything is built
 * from the injected environment (platform, env vars, home dir) so tests can
 * point it at temporary directories.
 */

export interface RunResult {
  /** Exit code; null if the process did not exit normally. */
  code: number | null
  stdout: string
  stderr: string
  /** Spawn error code (ENOENT, EACCES, …) or 'TIMEOUT'. */
  error: string | null
}

export type Runner = (file: string, args: readonly string[], timeoutMs: number, signal?: AbortSignal) => Promise<RunResult>

export interface ToolEnv {
  platform: NodeJS.Platform
  env: Readonly<Record<string, string | undefined>>
  homedir: string
  run?: Runner
  now?: () => Date
  /** Override the common install locations (tests); default `candidatePaths`. */
  candidates?: (id: ToolId) => string[]
}

export interface ToolSpec {
  id: ToolId
  label: string
  optional: boolean
  usedFor: string
  /** Executable names to look for in PATH (without extension on Windows). */
  names: readonly string[]
  versionArgs: readonly string[]
  versionPattern: RegExp
  timeoutMs: number
  /** Minimum major version, if older ones cannot work. */
  minMajor?: number
  /**
   * Files next to the executable that hold the version, read when the version
   * command prints none (Windows soffice.exe prints nothing).
   */
  versionFiles?: (exe: string) => string[]
}

export const TOOL_SPECS: Readonly<Record<ToolId, ToolSpec>> = {
  libreoffice: {
    id: 'libreoffice',
    label: 'LibreOffice',
    optional: false,
    usedFor: '.doc 转换（S3 Word 导入用）',
    // On Windows soffice.com writes the version to the console; soffice.exe prints nothing.
    names: ['soffice', 'libreoffice'],
    versionArgs: ['--version'],
    versionPattern: /LibreOffice(?:Dev)?\s+v?(\d+(?:\.\d+)+)/i,
    timeoutMs: 30_000,
    // Windows/Linux: <install>/program/version.ini or versionrc;
    // macOS: LibreOffice.app/Contents/Resources/versionrc.
    versionFiles: (exe) => {
      const dir = path.dirname(exe)
      return [
        path.join(dir, 'version.ini'),
        path.join(dir, 'versionrc'),
        path.join(dir, '..', 'Resources', 'versionrc')
      ]
    }
  },
  pandoc: {
    id: 'pandoc',
    label: 'Pandoc',
    optional: false,
    usedFor: 'LaTeX 转 Word 公式（S5 导出用）',
    names: ['pandoc'],
    versionArgs: ['--version'],
    versionPattern: /^pandoc(?:\.exe)?\s+v?(\d+(?:\.\d+)+)/im,
    timeoutMs: 15_000
  },
  mineru: {
    id: 'mineru',
    label: 'MinerU',
    optional: false,
    usedFor: 'S6 PDF 导入用',
    // `mineru --version` prints e.g. "mineru, version 2.5.4" (slow: imports Python packages).
    names: ['mineru'],
    versionArgs: ['--version'],
    versionPattern: /version\s+v?(\d+(?:\.\d+)+)/i,
    timeoutMs: 60_000
  },
  ppstructure: {
    id: 'ppstructure',
    label: 'PP-StructureV3',
    optional: true,
    usedFor: 'S6 PDF 导入用（可选）',
    // PP-StructureV3 ships with the PaddleOCR 3.x CLI (`paddleocr pp_structurev3 …`).
    names: ['paddleocr'],
    versionArgs: ['--version'],
    versionPattern: /paddleocr\D{0,20}?(\d+(?:\.\d+)+)/i,
    timeoutMs: 60_000,
    minMajor: 3
  }
}

const GENERIC_VERSION = /(\d+\.\d+(?:\.\d+)*)/

/** Version from an install's version file (LibreOffice version.ini / versionrc), or null. */
export function parseVersionFile(content: string): string | null {
  const m = /^\s*(?:MsiProductVersion|ProductVersion)\s*=\s*v?(\d+(?:\.\d+)+)/im.exec(content)
  return m?.[1] ?? null
}

function versionFromFiles(spec: ToolSpec, exe: string): string | null {
  for (const file of spec.versionFiles?.(exe) ?? []) {
    try {
      const v = parseVersionFile(fs.readFileSync(file, 'utf8'))
      if (v) return v
    } catch {
      // missing or unreadable: try the next one
    }
  }
  return null
}

/** Version from tool output: tool-specific pattern first, then the first x.y[.z]. */
export function parseVersion(spec: ToolSpec, output: string): string | null {
  const m = spec.versionPattern.exec(output) ?? GENERIC_VERSION.exec(output)
  return m?.[1] ?? null
}

/**
 * Windows extensions tried in PATH. Only real executables: execFile without a
 * shell cannot run .cmd/.bat. `.com` first (soffice.com prints its version).
 */
const WINDOWS_EXTS = ['.com', '.exe']

function envValue(env: ToolEnv['env'], name: string): string | undefined {
  // Windows env var names are case-insensitive (Path vs PATH).
  const direct = env[name]
  if (direct !== undefined) return direct
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase())
  return key === undefined ? undefined : env[key]
}

/** Common install locations per platform (checked after PATH). */
export function candidatePaths(id: ToolId, te: ToolEnv): string[] {
  const home = te.homedir
  if (te.platform === 'win32') {
    const p = path.win32
    const programFiles = [envValue(te.env, 'ProgramFiles'), envValue(te.env, 'ProgramFiles(x86)')].filter(
      (v): v is string => !!v
    )
    const localAppData = envValue(te.env, 'LOCALAPPDATA') ?? p.join(home, 'AppData', 'Local')
    const condaRoots = ['miniconda3', 'anaconda3', 'miniforge3'].map((d) => p.join(home, d))
    switch (id) {
      case 'libreoffice':
        return programFiles.flatMap((pf) => [
          p.join(pf, 'LibreOffice', 'program', 'soffice.com'),
          p.join(pf, 'LibreOffice', 'program', 'soffice.exe')
        ])
      case 'pandoc':
        return [
          p.join(localAppData, 'Pandoc', 'pandoc.exe'),
          ...programFiles.map((pf) => p.join(pf, 'Pandoc', 'pandoc.exe'))
        ]
      case 'mineru':
      case 'ppstructure': {
        const exe = id === 'mineru' ? 'mineru.exe' : 'paddleocr.exe'
        const env = id === 'mineru' ? 'mineru' : 'paddleocr'
        return condaRoots.flatMap((root) => [
          p.join(root, 'envs', env, 'Scripts', exe),
          p.join(root, 'Scripts', exe)
        ])
      }
    }
  }
  const p = path.posix
  const binDirs = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', p.join(home, '.local', 'bin')]
  const condaRoots = ['miniconda3', 'anaconda3', 'miniforge3'].map((d) => p.join(home, d))
  switch (id) {
    case 'libreoffice':
      return te.platform === 'darwin'
        ? [
            '/Applications/LibreOffice.app/Contents/MacOS/soffice',
            p.join(home, 'Applications', 'LibreOffice.app', 'Contents', 'MacOS', 'soffice'),
            ...binDirs.map((d) => p.join(d, 'soffice'))
          ]
        : [
            ...binDirs.flatMap((d) => [p.join(d, 'soffice'), p.join(d, 'libreoffice')]),
            '/usr/lib/libreoffice/program/soffice',
            '/snap/bin/libreoffice'
          ]
    case 'pandoc':
      return [...binDirs, p.join(home, '.cabal', 'bin')].map((d) => p.join(d, 'pandoc'))
    case 'mineru':
    case 'ppstructure': {
      const exe = id === 'mineru' ? 'mineru' : 'paddleocr'
      return [
        ...binDirs.map((d) => p.join(d, exe)),
        ...condaRoots.flatMap((root) => [p.join(root, 'envs', exe, 'bin', exe), p.join(root, 'bin', exe)])
      ]
    }
  }
}

function isExecutableFile(file: string, platform: NodeJS.Platform): boolean {
  try {
    if (!fs.statSync(file).isFile()) return false
    if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Search PATH for the spec's executable names. */
export function findInPath(spec: ToolSpec, te: ToolEnv): string | null {
  const pathVar = envValue(te.env, 'PATH') ?? ''
  const win = te.platform === 'win32'
  const pathApi = win ? path.win32 : path.posix
  const dirs = pathVar.split(win ? ';' : ':').filter((d) => d.trim() !== '')
  const exts = win ? WINDOWS_EXTS : ['']
  for (const dir of dirs) {
    for (const name of spec.names) {
      for (const ext of exts) {
        const file = pathApi.join(dir.trim(), name + ext)
        if (isExecutableFile(file, te.platform)) return file
      }
    }
  }
  return null
}

/**
 * A manually chosen macOS app bundle ("LibreOffice.app") maps to the executable
 * inside it (Contents/MacOS/<name>).
 */
export function resolveManualPath(spec: ToolSpec, manualPath: string, te: ToolEnv): string {
  if (te.platform === 'win32' && /\.exe$/i.test(manualPath)) {
    // soffice.exe prints no version; the console twin soffice.com does.
    const com = manualPath.replace(/\.exe$/i, '.com')
    return isExecutableFile(com, te.platform) ? com : manualPath
  }
  if (te.platform !== 'darwin' || !manualPath.endsWith('.app')) return manualPath
  for (const name of spec.names) {
    const inner = path.posix.join(manualPath, 'Contents', 'MacOS', name)
    if (isExecutableFile(inner, te.platform)) return inner
  }
  return manualPath
}

/** Default runner: execFile without a shell, with timeout and cancellation. */
export const execRunner: Runner = (file, args, timeoutMs, signal) =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    execFile(
      file,
      [...args],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8', signal },
      (err, stdout, stderr) => {
        if (signal?.aborted) {
          reject(signal.reason)
          return
        }
        if (!err) {
          resolve({ code: 0, stdout, stderr, error: null })
          return
        }
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: unknown }
        if (e.killed) {
          resolve({ code: null, stdout, stderr, error: 'TIMEOUT' })
        } else if (typeof e.code === 'number') {
          resolve({ code: e.code, stdout, stderr, error: null })
        } else {
          resolve({ code: null, stdout, stderr, error: typeof e.code === 'string' ? e.code : 'ERROR' })
        }
      }
    )
  })

function snippet(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 160 ? `${line.slice(0, 160)}…` : line
}

/** Detect one tool. `manualPath` (if set) is the only place looked at. */
export async function detectTool(
  spec: ToolSpec,
  manualPath: string | null,
  te: ToolEnv,
  signal?: AbortSignal
): Promise<ToolCheck> {
  signal?.throwIfAborted()
  const checkedAt = (te.now ?? (() => new Date()))().toISOString()
  const source: ToolCheck['source'] = manualPath ? 'manual' : 'auto'
  let file: string | null
  if (manualPath) {
    const resolved = resolveManualPath(spec, manualPath, te)
    file = isExecutableFile(resolved, te.platform) ? resolved : null
    if (!file) {
      const exists = fs.existsSync(resolved)
      return {
        status: exists ? 'error' : 'not_found',
        path: resolved,
        source,
        version: null,
        message: exists ? '指定的路径不是可执行文件' : '指定的路径不存在',
        checkedAt
      }
    }
  } else {
    file =
      findInPath(spec, te) ??
      (te.candidates ?? ((id: ToolId) => candidatePaths(id, te)))(spec.id).find((c) =>
        isExecutableFile(c, te.platform)
      ) ??
      null
    if (!file) {
      return {
        status: 'not_found',
        path: null,
        source,
        version: null,
        message: `未找到 ${spec.label}，可手动指定可执行文件`,
        checkedAt
      }
    }
  }

  const run = te.run ?? execRunner
  signal?.throwIfAborted()
  const res = await run(file, spec.versionArgs, spec.timeoutMs, signal)
  signal?.throwIfAborted()
  const base = { path: file, source, checkedAt }
  if (res.error === 'ENOENT') {
    return { ...base, status: 'not_found', version: null, message: '可执行文件不存在' }
  }
  if (res.error === 'TIMEOUT') {
    return { ...base, status: 'error', version: null, message: `运行超时（${spec.timeoutMs / 1000} 秒）` }
  }
  if (res.error) {
    return { ...base, status: 'error', version: null, message: `无法运行（${res.error}）` }
  }
  const output = `${res.stdout}\n${res.stderr}`
  if (res.code !== 0) {
    const tail = snippet(res.stderr || res.stdout)
    return {
      ...base,
      status: 'error',
      version: null,
      message: `运行出错（退出码 ${res.code ?? '?'}）${tail ? `：${tail}` : ''}`
    }
  }
  const version = parseVersion(spec, output) ?? versionFromFiles(spec, file)
  if (version && spec.minMajor !== undefined && Number(version.split('.')[0]) < spec.minMajor) {
    return {
      ...base,
      status: 'error',
      version,
      message: `版本 ${version} 太旧，需要 ${spec.minMajor}.0 以上`
    }
  }
  return {
    ...base,
    status: 'ok',
    version,
    message: version ? `可用，版本 ${version}` : '已找到，版本未知'
  }
}
