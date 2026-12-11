import { defineChannels } from './define'

/**
 * Domain `settings`: non-sensitive settings (stored in the database), API keys
 * (encrypted outside the data directory; the renderer only ever sees a mask),
 * the OpenAI-compatible model adapter's "test connection", and external tool
 * detection. Design §3, §5, §6.2; settings page P10.
 */

// ---------------------------------------------------------------------------
// Model service (design §6.2)

export type LlmPresetId = 'tokenhub' | 'zhipu' | 'custom'

/** Which model a request uses: no images -> text model; with images -> vision model. */
export type LlmKind = 'text' | 'vision'

/**
 * Non-sensitive model settings (database). Empty strings mean "not set";
 * `visionBaseUrl` / `imageEditBaseUrl` empty = reuse `baseUrl`.
 */
export interface LlmConfig {
  preset: LlmPresetId
  /** OpenAI-compatible base URL, e.g. https://tokenhub.tencentmaas.com/v1 */
  baseUrl: string
  textModel: string
  visionModel: string
  /** 0..2, default 0 (S0 value). */
  temperature: number
  /** Value of the preset's reasoning field (e.g. `low`); '' = do not send. */
  reasoningEffort: string
  /** Optional separate endpoint for requests with images; '' = reuse `baseUrl`. */
  visionBaseUrl: string
  /** Image redraw (design §11, later): stored only, not used in S1. */
  imageEditModel: string
  /** '' = reuse `baseUrl`. */
  imageEditBaseUrl: string
  /** Per-request timeout in seconds (each attempt). */
  timeoutSec: number
  /** Extra attempts on 429 / 5xx / network errors (default 2). */
  maxRetries: number
  /** Parallel model requests for import tasks (default 2; used from S3). */
  concurrency: number
}

/** The three API keys. `vision` and `imageEdit` fall back to `general` when unset. */
export type ApiKeySlot = 'general' | 'vision' | 'imageEdit'

export const API_KEY_SLOTS: readonly ApiKeySlot[] = ['general', 'vision', 'imageEdit']

/** What the renderer may know about a key: never the key itself. */
export interface ApiKeyState {
  /** unset; set (readable); unreadable (stored but cannot be decrypted -> re-enter). */
  status: 'unset' | 'set' | 'unreadable'
  /** e.g. "••••••••3f9a" when `status === 'set'`, else null. */
  masked: string | null
}

export type LlmErrorKind =
  | 'not_configured'
  | 'auth'
  | 'not_found'
  | 'bad_request'
  | 'rate_limited'
  | 'server'
  | 'timeout'
  | 'network'
  | 'bad_response'

/** Result of one "test connection" probe (text or vision model). */
export interface LlmProbeResult {
  ok: boolean
  kind: LlmKind
  model: string
  /** Host of the endpoint used, e.g. "tokenhub.tencentmaas.com" ('' if not configured). */
  service: string
  durationMs: number
  /** Chinese one-line summary for the UI ("连接成功" / reason). */
  message: string
  errorKind: LlmErrorKind | null
  httpStatus: number | null
}

export interface LlmTestResult {
  testedAt: string
  text: LlmProbeResult
  vision: LlmProbeResult
}

export interface LlmStatus {
  /**
   * unconfigured: endpoint, model or general key missing/unreadable;
   * untested: configured, not tested since the last change;
   * ready: last test passed for text and vision; failed: last test failed.
   */
  state: 'unconfigured' | 'untested' | 'ready' | 'failed'
  /** Chinese summary for the status bar. */
  message: string
  lastTest: LlmTestResult | null
}

export interface LlmSettingsView {
  config: LlmConfig
  keys: Record<ApiKeySlot, ApiKeyState>
  /** False when the OS cannot encrypt (keys cannot be saved). */
  keyStorageAvailable: boolean
  status: LlmStatus
}

/**
 * `settings:saveLlm` input. `config` fields not given stay unchanged.
 * `keys`: a string sets the key, `null` clears it, absent = unchanged.
 */
export interface LlmSaveInput {
  config?: Partial<LlmConfig>
  keys?: Partial<Record<ApiKeySlot, string | null>>
}

/** One model call (design §6.2 "调用记录"). Null usage fields = 未知. */
export interface LlmCallRecord {
  id: number
  startedAt: string
  /** e.g. "test-text", "test-vision"; later "split-questions" etc. */
  purpose: string
  kind: LlmKind
  service: string
  model: string
  /** `model` reported by the service (version), null if not returned. */
  responseModel: string | null
  durationMs: number
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
  status: 'ok' | 'error'
  errorKind: LlmErrorKind | null
  httpStatus: number | null
  attempts: number
  message: string | null
}

// ---------------------------------------------------------------------------
// External tools (design §5)

export type ToolId = 'libreoffice' | 'pandoc' | 'mineru' | 'ppstructure'

export const TOOL_IDS: readonly ToolId[] = ['libreoffice', 'pandoc', 'mineru', 'ppstructure']

export interface ToolCheck {
  /** ok = runs and answered; not_found = no executable; error = found but failed. */
  status: 'ok' | 'not_found' | 'error'
  /** Executable that was checked (null if nothing found). */
  path: string | null
  /** manual = path set by the user; auto = PATH / common install locations. */
  source: 'manual' | 'auto'
  version: string | null
  /** Chinese one-line summary. */
  message: string
  checkedAt: string
}

export interface ToolInfo {
  id: ToolId
  label: string
  /** PP-StructureV3 is optional. */
  optional: boolean
  /** What it is used for, e.g. "S6 PDF 导入用". */
  usedFor: string
  /** User-chosen executable path, null = auto-detect. */
  manualPath: string | null
  /** Last detection result, null if never detected. */
  check: ToolCheck | null
}

// ---------------------------------------------------------------------------
// Other preferences

export type ThemeName = 'light' | 'dark'

/** Default local layout engine for PDF import (S6; S1 only stores it). */
export type PdfEngine = 'mineru' | 'ppstructure'

// ---------------------------------------------------------------------------

export interface SettingsIpc {
  /** Model settings, key masks and status. */
  'settings:getLlm': { args: []; result: LlmSettingsView }
  /** Save model settings and/or keys ("保存设置"). Clears the last test result. */
  'settings:saveLlm': { args: [input: LlmSaveInput]; result: LlmSettingsView }
  /** "测试连接": one minimal request each to the text and vision model (saved settings). */
  'settings:testLlm': { args: []; result: LlmTestResult }
  /** Latest model calls, newest first (default 50, max 500). */
  'settings:listLlmCalls': { args: [limit?: number]; result: LlmCallRecord[] }

  /** Stored tool paths and last detection results (does not run anything). */
  'settings:getTools': { args: []; result: ToolInfo[] }
  /** Run detection for one tool or all tools ("重新检测"); results are stored. */
  'settings:detectTools': { args: [id?: ToolId]; result: ToolInfo[] }
  /** Set a manual executable path (null = back to auto) and re-detect that tool. */
  'settings:setToolPath': { args: [id: ToolId, path: string | null]; result: ToolInfo }
  /** Open a file dialog to pick the executable; null if cancelled. */
  'settings:chooseToolPath': { args: [id: ToolId]; result: ToolInfo | null }

  'settings:getTheme': { args: []; result: ThemeName }
  'settings:setTheme': { args: [theme: ThemeName]; result: ThemeName }
  'settings:getPdfEngine': { args: []; result: PdfEngine }
  'settings:setPdfEngine': { args: [engine: PdfEngine]; result: PdfEngine }

  /** Open the data directory in Finder / Explorer. */
  'settings:openDataDir': { args: []; result: void }
}

export const SETTINGS_CHANNELS = defineChannels<SettingsIpc>()([
  'settings:getLlm',
  'settings:saveLlm',
  'settings:testLlm',
  'settings:listLlmCalls',
  'settings:getTools',
  'settings:detectTools',
  'settings:setToolPath',
  'settings:chooseToolPath',
  'settings:getTheme',
  'settings:setTheme',
  'settings:getPdfEngine',
  'settings:setPdfEngine',
  'settings:openDataDir'
])
