/**
 * Model service presets and defaults (design §6.2). Shared by the main process
 * (defaults, request building) and the settings page ("一键配置推荐").
 * No Node/Electron imports.
 */
import type { LlmConfig, LlmPresetId } from './ipc/settings'

export interface LlmPreset {
  id: LlmPresetId
  label: string
  /** OpenAI-compatible base URL filled in when the preset is chosen ('' for custom). */
  baseUrl: string
  /** Request body field carrying the reasoning level ('' in settings = field omitted). */
  reasoningParam: 'reasoning_effort'
  /** Allowed reasoning values; empty = free text (custom; '' = 不传). */
  reasoningOptions: readonly string[]
  /** Values not yet checked against the live service (design §15 pending item 3, fix in S3). */
  unverified: boolean
  /** "一键配置推荐" values (keys are never touched). */
  recommended: Pick<LlmConfig, 'textModel' | 'visionModel' | 'temperature' | 'reasoningEffort'>
}

const GLM_RECOMMENDED = {
  textModel: 'glm-5.4',
  visionModel: 'glm-5.4',
  temperature: 0,
  reasoningEffort: 'low'
} as const

export const LLM_PRESETS: Readonly<Record<LlmPresetId, LlmPreset>> = {
  tokenhub: {
    id: 'tokenhub',
    label: '腾讯云 TokenHub',
    baseUrl: 'https://tokenhub.tencentmaas.com/v1',
    // GLM-5.4 on TokenHub: low / high / max; service default max, cannot be turned off.
    reasoningParam: 'reasoning_effort',
    reasoningOptions: ['low', 'high', 'max'],
    unverified: true, // pay-as-you-go endpoint vs. Token Plan endpoint not yet confirmed
    recommended: GLM_RECOMMENDED
  },
  zhipu: {
    id: 'zhipu',
    label: '智谱官方',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    reasoningParam: 'reasoning_effort',
    reasoningOptions: ['low', 'high', 'max'],
    unverified: true, // endpoint, model name and reasoning field to be verified in S3
    recommended: GLM_RECOMMENDED
  },
  custom: {
    id: 'custom',
    label: '自定义',
    baseUrl: '',
    reasoningParam: 'reasoning_effort',
    reasoningOptions: [],
    unverified: false,
    recommended: GLM_RECOMMENDED
  }
}

export const LLM_PRESET_IDS: readonly LlmPresetId[] = ['tokenhub', 'zhipu', 'custom']

/** Settings before the user saved anything: TokenHub + GLM-5.4 starting values (§6.2). */
export const DEFAULT_LLM_CONFIG: Readonly<LlmConfig> = {
  preset: 'tokenhub',
  baseUrl: LLM_PRESETS.tokenhub.baseUrl,
  ...GLM_RECOMMENDED,
  visionBaseUrl: '',
  imageEditModel: '',
  imageEditBaseUrl: '',
  timeoutSec: 180,
  maxRetries: 2,
  concurrency: 2
}

/** Limits enforced by the main process when saving. */
export const LLM_LIMITS = {
  temperature: { min: 0, max: 2 },
  timeoutSec: { min: 5, max: 1800 },
  maxRetries: { min: 0, max: 5 },
  concurrency: { min: 1, max: 8 }
} as const

/**
 * Apply a preset: endpoint (except for custom, which keeps what is there) plus
 * the recommended model values. Never touches keys. Used for "一键配置推荐"
 * and when the preset dropdown changes.
 */
export function applyLlmPreset(config: LlmConfig, presetId: LlmPresetId): LlmConfig {
  const preset = LLM_PRESETS[presetId]
  return {
    ...config,
    preset: presetId,
    baseUrl: presetId === 'custom' ? config.baseUrl : preset.baseUrl,
    ...preset.recommended
  }
}
