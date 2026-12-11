import { afterEach, describe, expect, it } from 'vitest'
import {
  baseUrlProblem,
  chatCompletion,
  chatCompletionsUrl,
  LlmError,
  parseRetryAfter,
  type ChatParams
} from '../src/main/llm/client'
import { okBody, startFakeLlmServer, type FakeReply } from './helpers/settings'

// Fake credentials for the local fake server only.
const KEY = 'sk-fake-client-test-key-000111222333'
const params: ChatParams = {
  temperature: 0,
  reasoningParam: 'reasoning_effort',
  reasoningEffort: 'low',
  timeoutMs: 5000,
  maxRetries: 2
}
const messages = [{ role: 'user' as const, content: 'ping' }]

let closeServer: (() => Promise<void>) | undefined
afterEach(async () => {
  await closeServer?.()
  closeServer = undefined
})

async function server(reply: (index: number) => FakeReply) {
  const s = await startFakeLlmServer((_req, i) => reply(i))
  closeServer = s.close
  return s
}

function recorder() {
  const delays: number[] = []
  return { delays, sleep: async (ms: number) => void delays.push(ms) }
}

async function expectLlmError(p: Promise<unknown>): Promise<LlmError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(LlmError)
    return err as LlmError
  }
  throw new Error('expected LlmError')
}

describe('chatCompletion against a local fake server', () => {
  it('sends an OpenAI-compatible request and parses content, model and usage', async () => {
    const s = await server(() => ({ status: 200, body: okBody('OK') }))
    const res = await chatCompletion(
      { baseUrl: s.baseUrl, apiKey: KEY, model: 'glm-5.4' },
      messages,
      { ...params, maxTokens: 32 }
    )
    expect(res).toMatchObject({
      content: 'OK',
      responseModel: 'glm-5.4-20261201',
      usage: { promptTokens: 7, completionTokens: 1, totalTokens: 8 },
      attempts: 1,
      httpStatus: 200
    })
    expect(s.requests).toHaveLength(1)
    const req = s.requests[0]!
    expect(req.method).toBe('POST')
    expect(req.url).toBe('/v1/chat/completions')
    expect(req.authorization).toBe(`Bearer ${KEY}`)
    expect(req.body).toMatchObject({
      model: 'glm-5.4',
      messages,
      temperature: 0,
      reasoning_effort: 'low',
      max_tokens: 32,
      stream: false
    })
  })

  it('omits the reasoning field when the level is empty and reports missing usage as null', async () => {
    const s = await server(() => ({ status: 200, body: okBody('hi', null) }))
    const res = await chatCompletion({ baseUrl: `${s.baseUrl}/`, apiKey: KEY, model: 'm' }, messages, {
      ...params,
      reasoningEffort: ''
    })
    expect(s.requests[0]!.body).not.toHaveProperty('reasoning_effort')
    expect(res.usage).toEqual({ promptTokens: null, completionTokens: null, totalTokens: null })
  })

  it('401: fails at once as auth error, and never repeats the key from the server message', async () => {
    const s = await server(() => ({
      status: 401,
      body: { error: { message: `Incorrect API key provided: ${KEY}` } }
    }))
    const t = recorder()
    const err = await expectLlmError(
      chatCompletion({ baseUrl: s.baseUrl, apiKey: KEY, model: 'm' }, messages, params, { sleep: t.sleep })
    )
    expect(err.kind).toBe('auth')
    expect(err.httpStatus).toBe(401)
    expect(err.attempts).toBe(1)
    expect(s.requests).toHaveLength(1)
    expect(t.delays).toEqual([])
    expect(err.message).toContain('API Key 无效')
    expect(err.message).not.toContain(KEY)
  })

  it.each([
    ['401', 401, (msg: string) => ({ error: { message: msg } })],
    ['200 without choices', 200, (msg: string) => ({ error: { message: msg } })]
  ] as const)('%s: a key straddling the 200-char cut leaves no prefix behind', async (_n, status, body) => {
    for (const pad of [185, 190, 194, 196, 199]) {
      const s = await server(() => ({ status, body: body(`${'x'.repeat(pad)} bad key ${KEY}`) }))
      const err = await expectLlmError(
        chatCompletion({ baseUrl: s.baseUrl, apiKey: KEY, model: 'm' }, messages, params, { sleep: async () => {} })
      )
      for (let n = 4; n <= KEY.length; n++) expect(err.message).not.toContain(KEY.slice(0, n))
      await closeServer?.()
      closeServer = undefined
    }
  })

  it('also scrubs other stored keys passed in `redact`', async () => {
    const other = 'sk-fake-other-slot-key-999888777'
    const s = await server(() => ({ status: 400, body: { error: { message: `${'y'.repeat(190)} ${other}` } } }))
    const err = await expectLlmError(
      chatCompletion({ baseUrl: s.baseUrl, apiKey: KEY, model: 'm' }, messages, { ...params, redact: [other] })
    )
    expect(err.message).not.toContain(other.slice(0, 8))
  })

  it('429: backs off and retries, then succeeds', async () => {
    const s = await server((i) => (i < 2 ? { status: 429, body: { error: { message: 'busy' } } } : { status: 200, body: okBody() }))
    const t = recorder()
    const res = await chatCompletion({ baseUrl: s.baseUrl, apiKey: KEY, model: 'm' }, messages, params, {
      sleep: t.sleep,
      retryBaseDelayMs: 100
    })
    expect(res.attempts).toBe(3)
    expect(s.requests).toHaveLength(3)
    expect(t.delays).toEqual([100, 200]) // exponential backoff
  })

  it('429: honours Retry-After (capped)', async () => {
    const s = await server((i) =>
      i === 0
        ? { status: 429, headers: { 'Retry-After': '2' } }
        : i === 1
          ? { status: 429, headers: { 'Retry-After': '999' } }
          : { status: 200, body: okBody() }
    )
    const t = recorder()
    await chatCompletion({ baseUrl: s.baseUrl, apiKey: KEY, model: 'm' }, messages, params, {
      sleep: t.sleep,
      maxRetryDelayMs: 30_000
    })
    expect(t.delays).toEqual([2000, 30_000])
  })

  it('429: gives up after the retry limit (default 2 retries = 3 attempts)', async () => {
    const s = await server(() => ({ status: 429, body: { error: { message: 'rate limit' } } }))
    const t = recorder()
    const err = await expectLlmError(
      chatCompletion({ baseUrl: s.baseUrl, apiKey: KEY, model: 'm' }, messages, params, {
        sleep: t.sleep,
        retryBaseDelayMs: 10
      })
    )
    expect(err.kind).toBe('rate_limited')
    expect(err.attempts).toBe(3)
    expect(s.requests).toHaveLength(3)
    expect(t.delays).toHaveLength(2)
    expect(err.message).toContain('429')
  })

  it('5xx is retried; 404 and 400 are not', async () => {
    const s = await server((i) => (i === 0 ? { status: 503 } : { status: 200, body: okBody() }))
    const t = recorder()
    const ok = await chatCompletion({ baseUrl: s.baseUrl, apiKey: KEY, model: 'm' }, messages, params, {
      sleep: t.sleep
    })
    expect(ok.attempts).toBe(2)
    await closeServer?.()

    const s404 = await server(() => ({ status: 404, body: { error: { message: 'model not found' } } }))
    const e404 = await expectLlmError(
      chatCompletion({ baseUrl: s404.baseUrl, apiKey: KEY, model: 'nope' }, messages, params, { sleep: t.sleep })
    )
    expect(e404.kind).toBe('not_found')
    expect(e404.attempts).toBe(1)
    expect(e404.message).toContain('model not found')
    await closeServer?.()

    const s400 = await server(() => ({ status: 400, body: { message: 'bad param' } }))
    const e400 = await expectLlmError(
      chatCompletion({ baseUrl: s400.baseUrl, apiKey: KEY, model: 'm' }, messages, params, { sleep: t.sleep })
    )
    expect(e400.kind).toBe('bad_request')
    expect(e400.message).toContain('bad param')
  })

  it('times out when the server does not answer (not retried)', async () => {
    const s = await server(() => ({ status: 200, hang: true }))
    const started = Date.now()
    const err = await expectLlmError(
      chatCompletion({ baseUrl: s.baseUrl, apiKey: KEY, model: 'm' }, messages, { ...params, timeoutMs: 300 })
    )
    expect(err.kind).toBe('timeout')
    expect(err.attempts).toBe(1)
    expect(s.requests).toHaveLength(1)
    expect(Date.now() - started).toBeLessThan(3000)
    expect(err.message).toContain('超时')
  })

  it('reports network errors after retrying', async () => {
    const s = await server(() => ({ status: 200, body: okBody() }))
    const baseUrl = s.baseUrl
    await s.close()
    closeServer = undefined
    const t = recorder()
    const err = await expectLlmError(
      chatCompletion({ baseUrl, apiKey: KEY, model: 'm' }, messages, params, { sleep: t.sleep })
    )
    expect(err.kind).toBe('network')
    expect(err.attempts).toBe(3)
  })

  it('rejects a non-JSON or choice-less 200 as bad_response', async () => {
    const s = await server((i) => (i === 0 ? { status: 200, body: '<html>proxy</html>' } : { status: 200, body: { foo: 1 } }))
    for (let i = 0; i < 2; i++) {
      const err = await expectLlmError(
        chatCompletion({ baseUrl: s.baseUrl, apiKey: KEY, model: 'm' }, messages, params)
      )
      expect(err.kind).toBe('bad_response')
    }
  })

  it('treats an invalid base URL as not configured without sending anything', async () => {
    const err = await expectLlmError(
      chatCompletion({ baseUrl: 'ftp://x', apiKey: KEY, model: 'm' }, messages, params)
    )
    expect(err.kind).toBe('not_configured')
  })

  it('refuses plain http to a non-local host (key would travel in clear text)', async () => {
    let called = false
    const err = await expectLlmError(
      chatCompletion({ baseUrl: 'http://api.example.com/v1', apiKey: KEY, model: 'm' }, messages, params, {
        fetch: async () => {
          called = true
          throw new Error('must not be called')
        }
      })
    )
    expect(err.kind).toBe('not_configured')
    expect(err.message).toContain('https')
    expect(called).toBe(false)
  })
})

describe('client helpers', () => {
  it('allows https anywhere and http only to this machine', () => {
    expect(baseUrlProblem('https://tokenhub.tencentmaas.com/v1')).toBeNull()
    for (const local of ['http://localhost:8080/v1', 'http://127.0.0.1:1/v1', 'http://[::1]:9/v1']) {
      expect(baseUrlProblem(local)).toBeNull()
    }
    expect(baseUrlProblem('http://192.168.1.5/v1')).toContain('https')
    expect(baseUrlProblem('http://localhost.evil.com/v1')).toContain('https')
    expect(baseUrlProblem('file:///etc/passwd')).not.toBeNull()
    expect(baseUrlProblem('nonsense')).not.toBeNull()
  })

  it('builds the completions URL', () => {
    expect(chatCompletionsUrl('https://tokenhub.tencentmaas.com/v1')).toBe(
      'https://tokenhub.tencentmaas.com/v1/chat/completions'
    )
    expect(chatCompletionsUrl('https://open.bigmodel.cn/api/paas/v4/')).toBe(
      'https://open.bigmodel.cn/api/paas/v4/chat/completions'
    )
  })

  it('parses Retry-After seconds and dates', () => {
    const now = Date.parse('2026-12-11T00:00:00Z')
    expect(parseRetryAfter('3', now)).toBe(3000)
    expect(parseRetryAfter('Fri, 11 Dec 2026 00:00:05 GMT', now)).toBe(5000)
    expect(parseRetryAfter('soon', now)).toBeNull()
    expect(parseRetryAfter(null, now)).toBeNull()
  })
})
