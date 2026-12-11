/**
 * Pure helpers for the settings page (P10): model-settings draft, key drafts,
 * save input, error text. No DOM or React here so Vitest can run it in Node.
 */
import type {
  ApiKeySlot,
  ApiKeyState,
  LlmCallRecord,
  LlmConfig,
  LlmPresetId,
  LlmSaveInput
} from '../../../../shared/ipc/settings'
import { LLM_LIMITS, applyLlmPreset } from '../../../../shared/llmPresets'

// ---------------------------------------------------------------------------
// Keys

/**
 * Pending change to one API key. The plaintext lives only here (and in the
 * input element) until "保存设置"; the page resets all drafts to `keep` after
 * a successful save.
 */
export type KeyDraft = { mode: 'keep' } | { mode: 'set'; value: string } | { mode: 'clear' }
export type KeyDrafts = Record<ApiKeySlot, KeyDraft>

export const KEEP: KeyDraft = { mode: 'keep' }
export const KEEP_ALL_KEYS: KeyDrafts = { general: KEEP, vision: KEEP, imageEdit: KEEP }

/** Same rule as the main process: printable ASCII, no spaces. */
const KEY_PATTERN = /^[\x21-\x7e]+$/

/** What the key field shows while not editing. */
export function keySummary(state: ApiKeyState, draft: KeyDraft): string {
  if (draft.mode === 'clear') return '保存后清除'
  if (state.status === 'set') return state.masked ?? '已设置'
  if (state.status === 'unreadable') return '无法读取，请重新填写'
  return '未设置'
}

/** A key draft that changes something when saved (typed-but-empty counts as keep). */
function effectiveKey(draft: KeyDraft): string | null | undefined {
  if (draft.mode === 'clear') return null
  if (draft.mode === 'set' && draft.value.trim() !== '') return draft.value.trim()
  return undefined
}

// ---------------------------------------------------------------------------
// Config draft

/** Editable model settings: like LlmConfig, but temperature is the raw input text. */
export type LlmDraft = Omit<LlmConfig, 'temperature'> & { temperature: string }

export function toDraft(config: LlmConfig): LlmDraft {
  return { ...config, temperature: String(config.temperature) }
}

/** Temperature input -> number, or null if not a number within limits. */
export function parseTemperature(text: string): number | null {
  const t = text.trim()
  if (t === '' || !/^\d*\.?\d+$/.test(t)) return null
  const n = Number(t)
  const { min, max } = LLM_LIMITS.temperature
  return Number.isFinite(n) && n >= min && n <= max ? n : null
}

/** Draft -> config; an invalid temperature keeps the saved value (problems() reports it). */
export function fromDraft(draft: LlmDraft, saved: LlmConfig): LlmConfig {
  return { ...draft, temperature: parseTemperature(draft.temperature) ?? saved.temperature }
}

/**
 * Preset dropdown. A service preset fills its endpoint and the recommended
 * model values; "自定义" means everything is filled by hand (§6.2), so it only
 * changes the preset and keeps what the user typed ("一键配置推荐" still fills
 * the recommended values on demand).
 */
export function switchPreset(draft: LlmDraft, saved: LlmConfig, presetId: LlmPresetId): LlmDraft {
  if (presetId === 'custom') return { ...draft, preset: 'custom' }
  return toDraft(applyLlmPreset(fromDraft(draft, saved), presetId))
}

const KEY_FIELD_LABEL: Record<ApiKeySlot, string> = {
  general: 'API Key',
  vision: '视觉 API Key',
  imageEdit: '图片重画 API Key'
}

/** Problems the page can catch before saving (the main process checks again). */
export function draftProblems(draft: LlmDraft, keys: KeyDrafts): string[] {
  const problems: string[] = []
  if (parseTemperature(draft.temperature) === null) {
    const { min, max } = LLM_LIMITS.temperature
    problems.push(`温度：请填 ${min}～${max} 之间的数字`)
  }
  for (const slot of Object.keys(keys) as ApiKeySlot[]) {
    const value = effectiveKey(keys[slot])
    if (typeof value === 'string' && !KEY_PATTERN.test(value)) {
      problems.push(`${KEY_FIELD_LABEL[slot]}：只能包含英文字母、数字和符号，不能有空格`)
    }
  }
  return problems
}

/** `settings:saveLlm` input: only changed config fields and non-`keep` keys. */
export function buildSaveInput(draft: LlmDraft, saved: LlmConfig, keys: KeyDrafts): LlmSaveInput {
  const next = fromDraft(draft, saved)
  const config: Partial<LlmConfig> = {}
  for (const field of Object.keys(next) as (keyof LlmConfig)[]) {
    const value = next[field]
    if (typeof value === 'string' ? value.trim() !== saved[field] : value !== saved[field]) {
      ;(config as Record<string, unknown>)[field] = typeof value === 'string' ? value.trim() : value
    }
  }
  const keyChanges: Partial<Record<ApiKeySlot, string | null>> = {}
  for (const slot of Object.keys(keys) as ApiKeySlot[]) {
    const value = effectiveKey(keys[slot])
    if (value !== undefined) keyChanges[slot] = value
  }
  const input: LlmSaveInput = {}
  if (Object.keys(config).length > 0) input.config = config
  if (Object.keys(keyChanges).length > 0) input.keys = keyChanges
  return input
}

export function isDirty(draft: LlmDraft, saved: LlmConfig, keys: KeyDrafts): boolean {
  const input = buildSaveInput(draft, saved, keys)
  return input.config !== undefined || input.keys !== undefined || parseTemperature(draft.temperature) === null
}

// ---------------------------------------------------------------------------
// Error text

const FIELD_LABEL: Record<string, string> = {
  baseUrl: '接入点',
  visionBaseUrl: '视觉接入点',
  imageEditBaseUrl: '图片重画地址',
  textModel: '文本模型',
  visionModel: '视觉模型',
  reasoningEffort: '推理档位',
  imageEditModel: '图片重画模型',
  temperature: '温度',
  'keys.general': 'API Key',
  'keys.vision': '视觉 API Key',
  'keys.imageEdit': '图片重画 API Key',
  path: '路径'
}

const PROBLEM_TEXT: [RegExp, string][] = [
  [/^too long$/, '太长'],
  [/^control characters$/, '含有控制字符'],
  [/^only printable ASCII without spaces is allowed$/, '只能包含英文字母、数字和符号，不能有空格'],
  [/^must be ([\d.]+)\.\.([\d.]+)$/, '请填 $1～$2 之间的数'],
  [/^expected a number$/, '请填数字']
]

/**
 * Text for an IPC failure. Electron wraps main-process errors as
 * "Error invoking remote method 'ch': SomeError: message"; strip that and turn
 * the field names the validator uses into the page's labels.
 */
export function ipcErrorText(err: unknown): string {
  let text = err instanceof Error ? err.message : String(err)
  text = text.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^[A-Za-z]*Error:\s*/, '')
  const m = /^([A-Za-z.]+)\s*[:：]\s*(.*)$/s.exec(text)
  if (m && m[1] && m[2] !== undefined && FIELD_LABEL[m[1]]) {
    let problem = m[2]
    for (const [re, zh] of PROBLEM_TEXT) problem = problem.replace(re, zh)
    text = `${FIELD_LABEL[m[1]]}：${problem}`
  }
  return text
}

// ---------------------------------------------------------------------------
// Display helpers

/** "1.2 秒" / "850 毫秒". */
export function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} 秒` : `${Math.round(ms)} 毫秒`
}

/** "12 / 3"（输入 / 输出）, "未知" when the service did not report usage. */
export function formatUsage(call: Pick<LlmCallRecord, 'promptTokens' | 'completionTokens' | 'totalTokens'>): string {
  if (call.promptTokens === null && call.completionTokens === null) {
    return call.totalTokens === null ? '未知' : `共 ${call.totalTokens}`
  }
  return `${call.promptTokens ?? '?'} / ${call.completionTokens ?? '?'}`
}

/** ISO time -> "12-11 14:05:09" in local time ('' if unparsable). */
export function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

const PURPOSE_LABEL: Record<string, string> = {
  'test-text': '测试连接（文本）',
  'test-vision': '测试连接（视觉）'
}

export function purposeLabel(purpose: string): string {
  return PURPOSE_LABEL[purpose] ?? purpose
}
