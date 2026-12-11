import { describe, expect, it } from 'vitest'
import {
  KEEP_ALL_KEYS,
  buildSaveInput,
  draftProblems,
  formatDuration,
  formatUsage,
  ipcErrorText,
  isDirty,
  keySummary,
  parseTemperature,
  switchPreset,
  toDraft,
  type KeyDrafts
} from '../src/renderer/src/pages/settings/form'
import { DEFAULT_LLM_CONFIG, applyLlmPreset } from '../src/shared/llmPresets'
import type { LlmConfig } from '../src/shared/ipc/settings'

const saved: LlmConfig = { ...DEFAULT_LLM_CONFIG }

describe('settings page: key display', () => {
  it('never shows anything but the mask from the main process', () => {
    expect(keySummary({ status: 'set', masked: '••••••••3f9a' }, { mode: 'keep' })).toBe('••••••••3f9a')
    expect(keySummary({ status: 'set', masked: null }, { mode: 'keep' })).toBe('已设置')
    expect(keySummary({ status: 'unreadable', masked: null }, { mode: 'keep' })).toBe('无法读取，请重新填写')
    expect(keySummary({ status: 'unset', masked: null }, { mode: 'keep' })).toBe('未设置')
    expect(keySummary({ status: 'set', masked: '••••••••3f9a' }, { mode: 'clear' })).toBe('保存后清除')
  })
})

describe('settings page: save input', () => {
  it('sends nothing when nothing changed', () => {
    const draft = toDraft(saved)
    expect(buildSaveInput(draft, saved, KEEP_ALL_KEYS)).toEqual({})
    expect(isDirty(draft, saved, KEEP_ALL_KEYS)).toBe(false)
  })

  it('sends only changed, trimmed config fields', () => {
    const draft = { ...toDraft(saved), baseUrl: ' http://127.0.0.1:8787/v1 ', temperature: '0.3' }
    expect(buildSaveInput(draft, saved, KEEP_ALL_KEYS)).toEqual({
      config: { baseUrl: 'http://127.0.0.1:8787/v1', temperature: 0.3 }
    })
    expect(isDirty(draft, saved, KEEP_ALL_KEYS)).toBe(true)
  })

  it('maps key drafts: set -> trimmed string, clear -> null, empty or keep -> absent', () => {
    const keys: KeyDrafts = {
      general: { mode: 'set', value: '  sk-test-123  ' },
      vision: { mode: 'clear' },
      imageEdit: { mode: 'set', value: '   ' }
    }
    expect(buildSaveInput(toDraft(saved), saved, keys)).toEqual({
      keys: { general: 'sk-test-123', vision: null }
    })
  })

  it('preset switch fills endpoint and recommended values but no keys', () => {
    const next = applyLlmPreset({ ...saved, textModel: 'other', temperature: 1 }, 'zhipu')
    const input = buildSaveInput(toDraft(next), saved, KEEP_ALL_KEYS)
    expect(input.keys).toBeUndefined()
    expect(input.config).toEqual({ preset: 'zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' })
  })
})

describe('settings page: preset dropdown', () => {
  it('switching to 自定义 keeps the hand-filled fields', () => {
    const draft = { ...toDraft(saved), baseUrl: 'https://example.com/v1', textModel: 'my-text', visionModel: 'my-vision', temperature: '0.7', reasoningEffort: '' }
    expect(switchPreset(draft, saved, 'custom')).toEqual({ ...draft, preset: 'custom' })
  })

  it('switching to a service preset fills its endpoint and recommended values', () => {
    const draft = { ...toDraft(saved), preset: 'custom' as const, textModel: 'my-text', temperature: '0.7' }
    const next = switchPreset(draft, saved, 'zhipu')
    expect(next.baseUrl).toBe('https://open.bigmodel.cn/api/paas/v4')
    expect(next.textModel).toBe('glm-5.4')
    expect(next.temperature).toBe('0')
    expect(next.reasoningEffort).toBe('low')
  })
})

describe('settings page: validation', () => {
  it('parses temperature within 0..2 only', () => {
    expect(parseTemperature('0')).toBe(0)
    expect(parseTemperature('1.5')).toBe(1.5)
    expect(parseTemperature('.5')).toBe(0.5)
    expect(parseTemperature('2.1')).toBeNull()
    expect(parseTemperature('-1')).toBeNull()
    expect(parseTemperature('abc')).toBeNull()
    expect(parseTemperature('')).toBeNull()
  })

  it('reports bad temperature and keys with spaces without echoing the key', () => {
    const problems = draftProblems({ ...toDraft(saved), temperature: '3' }, {
      ...KEEP_ALL_KEYS,
      vision: { mode: 'set', value: 'sk secret' }
    })
    expect(problems).toHaveLength(2)
    expect(problems[0]).toContain('温度')
    expect(problems[1]).toContain('视觉 API Key')
    expect(problems.join()).not.toContain('secret')
    // An invalid temperature keeps the form dirty so the user sees the problem on save.
    expect(isDirty({ ...toDraft(saved), temperature: 'x' }, saved, KEEP_ALL_KEYS)).toBe(true)
  })
})

describe('settings page: IPC error text', () => {
  it('strips the Electron wrapper and names fields in Chinese', () => {
    const err = new Error(
      "Error invoking remote method 'settings:saveLlm': IpcValidationError: baseUrl：非本机地址必须用 https://（http 会让 Key 明文经过网络）"
    )
    expect(ipcErrorText(err)).toBe('接入点：非本机地址必须用 https://（http 会让 Key 明文经过网络）')
  })

  it('translates the English validator messages it knows', () => {
    expect(ipcErrorText(new Error("Error invoking remote method 'x': IpcValidationError: keys.general: too long"))).toBe(
      'API Key：太长'
    )
    expect(ipcErrorText(new Error("Error invoking remote method 'x': Error: temperature: must be 0..2"))).toBe(
      '温度：请填 0～2 之间的数'
    )
    expect(ipcErrorText('plain')).toBe('plain')
  })
})

describe('settings page: formatting', () => {
  it('formats duration and usage', () => {
    expect(formatDuration(850)).toBe('850 毫秒')
    expect(formatDuration(1234)).toBe('1.2 秒')
    expect(formatUsage({ promptTokens: 12, completionTokens: 3, totalTokens: 15 })).toBe('12 / 3')
    expect(formatUsage({ promptTokens: null, completionTokens: null, totalTokens: null })).toBe('未知')
    expect(formatUsage({ promptTokens: null, completionTokens: null, totalTokens: 9 })).toBe('共 9')
  })
})
