import type {
  ApiKeySlot,
  LlmConfig,
  LlmKind,
  LlmProbeResult,
  LlmTestResult
} from '../../shared/ipc/settings'
import { LLM_PRESETS } from '../../shared/llmPresets'
import type { KeyStore } from '../secrets/keyStore'
import type { LlmCallLog } from './callLog'
import {
  baseUrlProblem,
  chatCompletion,
  describeLlmError,
  LlmError,
  serviceName,
  type ChatEndpoint,
  type ChatMessage,
  type ChatSuccess,
  type ChatTransport
} from './client'

/** 64x64 solid red PNG for the vision probe (some services reject tiny images). */
const PROBE_IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsEty/UMZxgi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywLPLIEA68ZURwAAAABJRU5ErkJggg=='

/** "Test connection" uses the configured timeout, but at most this long. */
const PROBE_TIMEOUT_MAX_MS = 60_000
const PROBE_MAX_TOKENS = 32

export interface ResolvedEndpoint {
  kind: LlmKind
  service: string
  model: string
  /** null when something is missing (see `missing`). */
  endpoint: ChatEndpoint | null
  /** Chinese names of missing items, e.g. ["接入点", "API Key"]. */
  missing: string[]
  /** Problems that are not "missing" (unreadable key, http to a remote host), Chinese. */
  problems: string[]
}

/** Result of picking the key for a request. */
export interface ResolvedKey {
  key: string | null
  /** Chinese reason when the key cannot be used, e.g. "视觉 Key 无法读取，请重新填写". */
  problem: string | null
}

const SLOT_LABEL: Record<ApiKeySlot, string> = { general: 'API Key', vision: '视觉 Key', imageEdit: '图片重画 Key' }

/**
 * Key for a slot. `vision` / `imageEdit` reuse the general key ONLY when left
 * empty; a stored key that cannot be decrypted is an error, never a silent
 * fallback (the separate endpoint may belong to another provider).
 */
export function resolveKey(keys: KeyStore, slot: ApiKeySlot): ResolvedKey {
  const own = keys.state(slot)
  if (own.status === 'set') return { key: keys.get(slot), problem: null }
  if (own.status === 'unreadable') {
    return { key: null, problem: `${SLOT_LABEL[slot]} 无法读取，请重新填写` }
  }
  if (slot === 'general') return { key: null, problem: null }
  return resolveKey(keys, 'general')
}

/** Chinese message for an unusable endpoint: problems first, then missing items. */
export function describeResolveProblem(r: ResolvedEndpoint): string {
  const parts = [...r.problems]
  if (r.missing.length > 0) parts.push(describeLlmError('not_configured', { detail: `缺少${r.missing.join('、')}` }))
  return parts.join('；')
}

export interface LlmServiceDeps {
  getConfig: () => LlmConfig
  keys: KeyStore
  callLog: LlmCallLog
  transport?: ChatTransport
  now?: () => Date
}

/**
 * Settings-aware model access: picks text vs vision endpoint/model/key
 * (vision endpoint and key fall back to the general ones only when left
 * empty, see `resolveKey`), calls the
 * OpenAI-compatible client and records every call in the call log.
 */
export class LlmService {
  constructor(private readonly deps: LlmServiceDeps) {}

  resolve(kind: LlmKind): ResolvedEndpoint {
    const c = this.deps.getConfig()
    const baseUrl = kind === 'vision' && c.visionBaseUrl !== '' ? c.visionBaseUrl : c.baseUrl
    const model = kind === 'vision' ? c.visionModel : c.textModel
    const { key: apiKey, problem: keyProblem } = resolveKey(
      this.deps.keys,
      kind === 'vision' ? 'vision' : 'general'
    )
    const missing: string[] = []
    const problems: string[] = []
    if (baseUrl === '') missing.push('接入点')
    else {
      const urlProblem = baseUrlProblem(baseUrl)
      if (urlProblem) problems.push(urlProblem)
    }
    if (model === '') missing.push(kind === 'vision' ? '视觉模型' : '文本模型')
    if (keyProblem) problems.push(keyProblem)
    else if (apiKey === null) missing.push('API Key')
    return {
      kind,
      service: serviceName(baseUrl),
      model,
      endpoint:
        missing.length === 0 && problems.length === 0 && apiKey !== null
          ? { baseUrl, apiKey, model }
          : null,
      missing,
      problems
    }
  }

  /**
   * One chat request with the text or vision model; recorded in the call log
   * (success or failure). Throws `LlmError`.
   */
  async chat(
    kind: LlmKind,
    purpose: string,
    messages: readonly ChatMessage[],
    opts: { maxTokens?: number; timeoutMs?: number } = {}
  ): Promise<ChatSuccess> {
    const c = this.deps.getConfig()
    const resolved = this.resolve(kind)
    if (!resolved.endpoint) {
      throw new LlmError('not_configured', describeResolveProblem(resolved), null, 0, 0)
    }
    const startedAt = (this.deps.now ?? (() => new Date()))().toISOString()
    const base = { startedAt, purpose, kind, service: resolved.service, model: resolved.model }
    try {
      const res = await chatCompletion(
        resolved.endpoint,
        messages,
        {
          temperature: c.temperature,
          reasoningParam: LLM_PRESETS[c.preset].reasoningParam,
          reasoningEffort: c.reasoningEffort,
          maxTokens: opts.maxTokens,
          timeoutMs: opts.timeoutMs ?? c.timeoutSec * 1000,
          maxRetries: c.maxRetries,
          redact: this.deps.keys.secrets()
        },
        this.deps.transport
      )
      this.deps.callLog.add({
        ...base,
        responseModel: res.responseModel,
        durationMs: res.durationMs,
        ...res.usage,
        status: 'ok',
        errorKind: null,
        httpStatus: res.httpStatus,
        attempts: res.attempts,
        message: null
      })
      return res
    } catch (err) {
      const e =
        err instanceof LlmError
          ? err
          : new LlmError('network', describeLlmError('network', {}), null, 1, 0)
      this.deps.callLog.add({
        ...base,
        responseModel: null,
        durationMs: e.durationMs,
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        status: 'error',
        errorKind: e.kind,
        httpStatus: e.httpStatus,
        attempts: e.attempts,
        message: e.message
      })
      throw e
    }
  }

  /** "测试连接": one minimal request to the text model and one (with an image) to the vision model. */
  async testConnection(): Promise<LlmTestResult> {
    const timeoutMs = Math.min(this.deps.getConfig().timeoutSec * 1000, PROBE_TIMEOUT_MAX_MS)
    const [text, vision] = await Promise.all([
      this.probe('text', [{ role: 'user', content: 'Reply with the single word OK.' }], timeoutMs),
      this.probe(
        'vision',
        [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'What color is this image? Answer in one word.' },
              { type: 'image_url', image_url: { url: PROBE_IMAGE } }
            ]
          }
        ],
        timeoutMs
      )
    ])
    return { testedAt: (this.deps.now ?? (() => new Date()))().toISOString(), text, vision }
  }

  private async probe(
    kind: LlmKind,
    messages: ChatMessage[],
    timeoutMs: number
  ): Promise<LlmProbeResult> {
    const resolved = this.resolve(kind)
    const base = { kind, model: resolved.model, service: resolved.service }
    try {
      const res = await this.chat(kind, `test-${kind}`, messages, {
        maxTokens: PROBE_MAX_TOKENS,
        timeoutMs
      })
      return {
        ...base,
        ok: true,
        durationMs: res.durationMs,
        message: '连接成功',
        errorKind: null,
        httpStatus: res.httpStatus
      }
    } catch (err) {
      const e =
        err instanceof LlmError
          ? err
          : new LlmError('network', describeLlmError('network', {}), null, 1, 0)
      return {
        ...base,
        ok: false,
        durationMs: e.durationMs,
        message: e.message,
        errorKind: e.kind,
        httpStatus: e.httpStatus
      }
    }
  }
}
