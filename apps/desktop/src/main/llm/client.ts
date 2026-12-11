import type { LlmErrorKind } from '../../shared/ipc/settings'
import { redactSecrets } from '../secrets/keyStore'

/**
 * OpenAI-compatible Chat Completions client (design §6.2): one POST to
 * `<baseUrl>/chat/completions`, per-attempt timeout, bounded retries with
 * backoff on 429 / 5xx / network errors. Knows nothing about settings; see
 * ./service.ts for endpoint resolution and the call log.
 *
 * API keys only go into the Authorization header. Error messages are passed
 * through `redactSecrets` so a key echoed by the server never leaves here.
 */

export interface ChatEndpoint {
  baseUrl: string
  apiKey: string
  model: string
}

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | ChatContentPart[]
}

export interface ChatParams {
  temperature: number
  /** Body field for the reasoning level (e.g. `reasoning_effort`); omitted if value is ''. */
  reasoningParam: string
  reasoningEffort: string
  maxTokens?: number
  /** Per attempt. */
  timeoutMs: number
  /** Extra attempts after the first (429 / 5xx / network only). */
  maxRetries: number
  /** Other secrets to scrub from error messages (e.g. all stored keys); the endpoint key always is. */
  redact?: readonly string[]
}

export interface ChatUsage {
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
}

export interface ChatSuccess {
  content: string
  responseModel: string | null
  usage: ChatUsage
  durationMs: number
  attempts: number
  httpStatus: number
}

export class LlmError extends Error {
  override name = 'LlmError'
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    readonly httpStatus: number | null,
    readonly attempts: number,
    readonly durationMs: number
  ) {
    super(message)
  }
}

export interface ChatTransport {
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  /** First backoff delay; doubles per retry (default 1000 ms). */
  retryBaseDelayMs?: number
  /** Cap for backoff and Retry-After (default 30 s). */
  maxRetryDelayMs?: number
  now?: () => number
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504])
const DETAIL_MAX = 200

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Why a base URL is not allowed (Chinese, for the UI), or null if it is fine:
 * https anywhere; plain http only to this machine (keys would cross the
 * network in clear text otherwise).
 */
export function baseUrlProblem(baseUrl: string): string | null {
  let url: URL
  try {
    url = new URL(baseUrl.trim())
  } catch {
    return '接入点地址无效'
  }
  if (url.protocol === 'https:') return null
  if (url.protocol === 'http:') {
    return LOOPBACK_HOSTS.has(url.hostname) ? null : '非本机地址必须用 https://（http 会让 Key 明文经过网络）'
  }
  return '接入点只支持 https:// 地址'
}

/** `<baseUrl>/chat/completions`; throws if `baseUrlProblem` objects. */
export function chatCompletionsUrl(baseUrl: string): string {
  const problem = baseUrlProblem(baseUrl)
  if (problem) throw new Error(problem)
  return `${new URL(baseUrl.trim()).href.replace(/\/+$/, '')}/chat/completions`
}

/** Host part of a base URL for logs and UI ('' if invalid). */
export function serviceName(baseUrl: string): string {
  try {
    return new URL(baseUrl.trim()).host
  } catch {
    return ''
  }
}

/** Retry-After header (seconds or HTTP date) in ms, or null. */
export function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null
  const trimmed = value.trim()
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed) * 1000)
  const date = Date.parse(trimmed)
  return Number.isNaN(date) ? null : Math.max(0, date - now)
}

function numberOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * Short detail from an error body. Secrets are removed BEFORE truncating, so a
 * key that straddles the cut can never leave a readable prefix behind.
 */
function errorDetail(body: string, secrets: readonly string[]): string {
  let detail = body
  try {
    const json = JSON.parse(body) as Record<string, unknown>
    const err = json['error']
    if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
      detail = (err as { message: string }).message
    } else if (typeof err === 'string') {
      detail = err
    } else if (typeof json['message'] === 'string') {
      detail = json['message']
    } else if (typeof json['msg'] === 'string') {
      detail = json['msg']
    }
  } catch {
    // not JSON: keep raw text
  }
  detail = redactSecrets(detail, secrets).replace(/\s+/g, ' ').trim()
  return detail.length > DETAIL_MAX ? `${detail.slice(0, DETAIL_MAX)}…` : detail
}

function kindForStatus(status: number): LlmErrorKind {
  if (status === 401 || status === 403) return 'auth'
  if (status === 404) return 'not_found'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server'
  return 'bad_request'
}

/** Chinese one-line message for the UI. */
export function describeLlmError(
  kind: LlmErrorKind,
  opts: { httpStatus?: number | null; detail?: string; timeoutSec?: number; attempts?: number }
): string {
  const http = opts.httpStatus ? `（HTTP ${opts.httpStatus}）` : ''
  const detail = opts.detail ? `：${opts.detail}` : ''
  const tries = opts.attempts && opts.attempts > 1 ? `，已尝试 ${opts.attempts} 次` : ''
  switch (kind) {
    case 'not_configured':
      return `未配置${detail}`
    case 'auth':
      return `API Key 无效或没有权限${http}${detail}`
    case 'not_found':
      return `接入点或模型不存在${http}${detail}`
    case 'bad_request':
      return `请求被拒绝${http}，可能是模型名或参数不对${detail}`
    case 'rate_limited':
      return `请求过于频繁或额度不足${http}${tries}${detail}`
    case 'server':
      return `服务端出错${http}${tries}${detail}`
    case 'timeout':
      return `超时（${opts.timeoutSec ?? '?'} 秒无响应）`
    case 'network':
      return `连不上接入点${tries}${detail}`
    case 'bad_response':
      return `返回内容不是有效的 Chat Completions 结果${detail}`
  }
}

type Attempt =
  | { type: 'response'; status: number; retryAfter: string | null; body: string }
  | { type: 'timeout' }
  | { type: 'network'; code: string }

async function attemptOnce(
  fetchImpl: typeof fetch,
  url: string,
  init: { headers: Record<string, string>; body: string },
  timeoutMs: number
): Promise<Attempt> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: init.headers,
      body: init.body,
      signal: controller.signal
    })
    const body = await res.text()
    return { type: 'response', status: res.status, retryAfter: res.headers.get('retry-after'), body }
  } catch (err) {
    if (controller.signal.aborted) return { type: 'timeout' }
    const cause = (err as { cause?: { code?: unknown } }).cause
    const code = typeof cause?.code === 'string' ? cause.code : err instanceof Error ? err.message : 'error'
    return { type: 'network', code }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Send one chat completion. Resolves with the first choice's text, or throws
 * `LlmError` (kind, HTTP status, attempts, duration; message in Chinese,
 * secrets redacted).
 */
export async function chatCompletion(
  endpoint: ChatEndpoint,
  messages: readonly ChatMessage[],
  params: ChatParams,
  transport: ChatTransport = {}
): Promise<ChatSuccess> {
  const fetchImpl = transport.fetch ?? fetch
  const sleep = transport.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = transport.now ?? Date.now
  const baseDelay = transport.retryBaseDelayMs ?? 1000
  const maxDelay = transport.maxRetryDelayMs ?? 30_000
  const secrets = [endpoint.apiKey, ...(params.redact ?? [])]
  const started = now()
  const fail = (kind: LlmErrorKind, attempts: number, httpStatus: number | null, detail?: string) =>
    new LlmError(
      kind,
      redactSecrets(
        describeLlmError(kind, { httpStatus, detail, attempts, timeoutSec: Math.round(params.timeoutMs / 1000) }),
        secrets
      ),
      httpStatus,
      attempts,
      now() - started
    )

  let url: string
  try {
    url = chatCompletionsUrl(endpoint.baseUrl)
  } catch (err) {
    throw fail('not_configured', 0, null, err instanceof Error ? err.message : '接入点地址无效')
  }

  const body: Record<string, unknown> = {
    model: endpoint.model,
    messages,
    temperature: params.temperature,
    stream: false
  }
  if (params.reasoningEffort !== '') body[params.reasoningParam] = params.reasoningEffort
  if (params.maxTokens !== undefined) body['max_tokens'] = params.maxTokens
  const init = {
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${endpoint.apiKey}`
    },
    body: JSON.stringify(body)
  }

  const maxAttempts = 1 + Math.max(0, params.maxRetries)
  for (let attempt = 1; ; attempt++) {
    const result = await attemptOnce(fetchImpl, url, init, params.timeoutMs)
    let retryDelay = baseDelay * 2 ** (attempt - 1)

    if (result.type === 'timeout') {
      // Not retried here: a slow request is usually slow again, and long jobs
      // are retried by the task queue.
      throw fail('timeout', attempt, null)
    }
    if (result.type === 'network') {
      if (attempt >= maxAttempts) throw fail('network', attempt, null, result.code)
    } else if (result.status >= 200 && result.status < 300) {
      let json: Record<string, unknown>
      try {
        json = JSON.parse(result.body) as Record<string, unknown>
      } catch {
        throw fail('bad_response', attempt, result.status)
      }
      const choices = json['choices']
      if (!Array.isArray(choices) || choices.length === 0) {
        throw fail('bad_response', attempt, result.status, errorDetail(result.body, secrets))
      }
      const message = (choices[0] as { message?: { content?: unknown } }).message
      const content = message?.content
      const text = typeof content === 'string' ? content : ''
      const usage = (json['usage'] ?? {}) as Record<string, unknown>
      return {
        content: text,
        responseModel: typeof json['model'] === 'string' ? json['model'] : null,
        usage: {
          promptTokens: numberOrNull(usage['prompt_tokens']),
          completionTokens: numberOrNull(usage['completion_tokens']),
          totalTokens: numberOrNull(usage['total_tokens'])
        },
        durationMs: now() - started,
        attempts: attempt,
        httpStatus: result.status
      }
    } else {
      const kind = kindForStatus(result.status)
      if (!RETRYABLE_STATUS.has(result.status) || attempt >= maxAttempts) {
        throw fail(kind, attempt, result.status, errorDetail(result.body, secrets))
      }
      const hinted = parseRetryAfter(result.retryAfter, now())
      if (hinted !== null) retryDelay = hinted
    }
    await sleep(Math.min(retryDelay, maxDelay))
  }
}
