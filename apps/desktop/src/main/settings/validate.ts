import {
  API_KEY_SLOTS,
  TOOL_IDS,
  type ApiKeySlot,
  type LlmConfig,
  type LlmSaveInput,
  type PdfEngine,
  type ThemeName,
  type ToolId
} from '../../shared/ipc/settings'
import { DEFAULT_LLM_CONFIG, LLM_LIMITS, LLM_PRESET_IDS } from '../../shared/llmPresets'
import { IpcValidationError } from '../ipc/register'
import { baseUrlProblem } from '../llm/client'

/**
 * Validation of renderer input for the settings domain (untrusted) and
 * normalisation of stored values (may come from an older/newer version).
 * Error messages never echo key values.
 */

const MAX_TEXT = 300
const MAX_KEY = 1024
const MAX_PATH = 4096

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function checkUrl(field: string, value: string): string {
  const v = value.trim()
  if (v === '') return ''
  const problem = baseUrlProblem(v)
  if (problem) throw new IpcValidationError(`${field}：${problem}`)
  const url = new URL(v)
  if (url.username || url.password) {
    throw new IpcValidationError(`${field}：地址里不能带用户名或密码`)
  }
  return v
}

function checkText(field: string, value: unknown): string {
  if (typeof value !== 'string') throw new IpcValidationError(`${field}: expected a string`)
  const v = value.trim()
  if (v.length > MAX_TEXT) throw new IpcValidationError(`${field}: too long`)
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(v)) throw new IpcValidationError(`${field}: control characters`)
  return v
}

function checkNumber(field: string, value: unknown, min: number, max: number, integer: boolean): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new IpcValidationError(`${field}: expected a number`)
  }
  if (integer && !Number.isInteger(value)) throw new IpcValidationError(`${field}: expected an integer`)
  if (value < min || value > max) throw new IpcValidationError(`${field}: must be ${min}..${max}`)
  return value
}

const CONFIG_FIELDS = Object.keys(DEFAULT_LLM_CONFIG) as (keyof LlmConfig)[]
const URL_FIELDS = new Set<keyof LlmConfig>(['baseUrl', 'visionBaseUrl', 'imageEditBaseUrl'])

/** Validate one config field; throws IpcValidationError. */
function checkField(field: keyof LlmConfig, value: unknown): LlmConfig[keyof LlmConfig] {
  switch (field) {
    case 'preset':
      if (!LLM_PRESET_IDS.includes(value as never)) throw new IpcValidationError('preset: unknown')
      return value as LlmConfig['preset']
    case 'temperature':
      return checkNumber(field, value, LLM_LIMITS.temperature.min, LLM_LIMITS.temperature.max, false)
    case 'timeoutSec':
      return checkNumber(field, value, LLM_LIMITS.timeoutSec.min, LLM_LIMITS.timeoutSec.max, true)
    case 'maxRetries':
      return checkNumber(field, value, LLM_LIMITS.maxRetries.min, LLM_LIMITS.maxRetries.max, true)
    case 'concurrency':
      return checkNumber(field, value, LLM_LIMITS.concurrency.min, LLM_LIMITS.concurrency.max, true)
    default: {
      const text = checkText(field, value)
      return URL_FIELDS.has(field) ? checkUrl(field, text) : text
    }
  }
}

/**
 * An API key from the renderer: printable ASCII without spaces (anything else
 * would break the Authorization header). Never include the value in errors.
 */
export function checkApiKey(slot: ApiKeySlot, value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string') throw new IpcValidationError(`keys.${slot}: expected string or null`)
  const v = value.trim()
  if (v === '') throw new IpcValidationError(`keys.${slot}: empty (use null to clear)`)
  if (v.length > MAX_KEY) throw new IpcValidationError(`keys.${slot}: too long`)
  if (!/^[\x21-\x7e]+$/.test(v)) {
    throw new IpcValidationError(`keys.${slot}: only printable ASCII without spaces is allowed`)
  }
  return v
}

export function parseLlmSaveInput(raw: unknown): LlmSaveInput {
  if (!isRecord(raw)) throw new IpcValidationError('settings:saveLlm expects an object')
  for (const k of Object.keys(raw)) {
    if (k !== 'config' && k !== 'keys') throw new IpcValidationError(`unknown field "${k}"`)
  }
  const out: LlmSaveInput = {}
  if (raw['config'] !== undefined) {
    const cfg = raw['config']
    if (!isRecord(cfg)) throw new IpcValidationError('config: expected an object')
    const patch: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(cfg)) {
      if (!CONFIG_FIELDS.includes(k as keyof LlmConfig)) {
        throw new IpcValidationError(`config: unknown field "${k}"`)
      }
      if (v !== undefined) patch[k] = checkField(k as keyof LlmConfig, v)
    }
    out.config = patch as Partial<LlmConfig>
  }
  if (raw['keys'] !== undefined) {
    const keys = raw['keys']
    if (!isRecord(keys)) throw new IpcValidationError('keys: expected an object')
    const patch: Partial<Record<ApiKeySlot, string | null>> = {}
    for (const [k, v] of Object.entries(keys)) {
      if (!API_KEY_SLOTS.includes(k as ApiKeySlot)) {
        throw new IpcValidationError(`keys: unknown slot "${k}"`)
      }
      if (v !== undefined) patch[k as ApiKeySlot] = checkApiKey(k as ApiKeySlot, v)
    }
    out.keys = patch
  }
  return out
}

/** Stored config merged over defaults; invalid stored fields fall back to defaults. */
export function normalizeLlmConfig(stored: unknown): LlmConfig {
  const out: LlmConfig = { ...DEFAULT_LLM_CONFIG }
  if (!isRecord(stored)) return out
  for (const field of CONFIG_FIELDS) {
    if (stored[field] === undefined) continue
    try {
      ;(out as unknown as Record<string, unknown>)[field] = checkField(field, stored[field])
    } catch {
      // keep default
    }
  }
  return out
}

export function isToolId(v: unknown): v is ToolId {
  return TOOL_IDS.includes(v as ToolId)
}

export function isThemeName(v: unknown): v is ThemeName {
  return v === 'light' || v === 'dark'
}

export function isPdfEngine(v: unknown): v is PdfEngine {
  return v === 'mineru' || v === 'ppstructure'
}

/** A manual tool path: absolute, no NUL, bounded length. */
export function checkToolPath(value: unknown, isAbsolute: (p: string) => boolean): string | null {
  if (value === null) return null
  if (typeof value !== 'string') throw new IpcValidationError('path: expected string or null')
  const v = value.trim()
  if (v === '' || v.length > MAX_PATH || v.includes('\u0000')) {
    throw new IpcValidationError('path: invalid')
  }
  if (!isAbsolute(v)) throw new IpcValidationError('path: must be absolute')
  return v
}
