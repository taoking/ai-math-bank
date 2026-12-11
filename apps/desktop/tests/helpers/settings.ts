import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { SecretCipher } from '../../src/main/secrets/keyStore'

/**
 * Stand-in for Electron safeStorage: real AES-256-GCM with a random in-memory
 * key (like the OS-held key). `available` can be switched off; `decrypt`
 * fails for data from another cipher instance ("other machine").
 */
export function createTestCipher(): SecretCipher & { available: boolean } {
  const key = crypto.randomBytes(32)
  return {
    available: true,
    isAvailable() {
      return this.available
    },
    encrypt(plain) {
      const iv = crypto.randomBytes(12)
      const c = crypto.createCipheriv('aes-256-gcm', key, iv)
      const data = Buffer.concat([c.update(plain, 'utf8'), c.final()])
      return Buffer.concat([iv, c.getAuthTag(), data])
    },
    decrypt(buf) {
      const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12))
      d.setAuthTag(buf.subarray(12, 28))
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8')
    }
  }
}

export interface RecordedRequest {
  method: string
  url: string
  authorization: string | undefined
  body: Record<string, unknown>
}

export type FakeReply = {
  status: number
  body?: unknown
  headers?: Record<string, string>
  /** Never answer (timeout tests). */
  hang?: boolean
}

/**
 * Local OpenAI-compatible fake. `reply` decides each answer from the request
 * (and the 0-based request index).
 */
export async function startFakeLlmServer(
  reply: (req: RecordedRequest, index: number) => FakeReply
): Promise<{ baseUrl: string; requests: RecordedRequest[]; close: () => Promise<void> }> {
  const requests: RecordedRequest[] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      let body: Record<string, unknown> = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      } catch {
        // leave empty
      }
      const recorded: RecordedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        authorization: req.headers.authorization,
        body
      }
      requests.push(recorded)
      const r = reply(recorded, requests.length - 1)
      if (r.hang) return
      const payload = typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {})
      res.writeHead(r.status, { 'Content-Type': 'application/json', ...r.headers })
      res.end(payload)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}

/** A successful Chat Completions body; `usage: null` omits the usage field. */
export function okBody(content = 'OK', usage: unknown = { prompt_tokens: 7, completion_tokens: 1, total_tokens: 8 }) {
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion',
    model: 'glm-5.4-20261201',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    ...(usage === null ? {} : { usage })
  }
}

/** Every regular file under `dir` (recursive). */
export function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    return e.isDirectory() ? listFiles(full) : e.isFile() ? [full] : []
  })
}

/** Files (under the given dirs/files) whose bytes contain `needle`. */
export function filesContaining(roots: readonly string[], needle: string): string[] {
  const files = roots.flatMap((r) => (fs.existsSync(r) && fs.statSync(r).isFile() ? [r] : listFiles(r)))
  const bytes = Buffer.from(needle, 'utf8')
  const utf16 = Buffer.from(needle, 'utf16le')
  return files.filter((f) => {
    const buf = fs.readFileSync(f)
    return buf.includes(bytes) || buf.includes(utf16)
  })
}
