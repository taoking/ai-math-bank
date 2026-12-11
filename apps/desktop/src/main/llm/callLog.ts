import type { LlmCallRecord, LlmErrorKind, LlmKind } from '../../shared/ipc/settings'
import type { Database } from '../db'

export type LlmCallInput = Omit<LlmCallRecord, 'id'>

/** Model call log (table `llm_calls`, design §6.2). Never contains keys or prompts. */
export class LlmCallLog {
  constructor(private readonly db: Database) {}

  add(call: LlmCallInput): void {
    this.db
      .prepare(
        `INSERT INTO llm_calls (started_at, purpose, kind, service, model, response_model,
           duration_ms, prompt_tokens, completion_tokens, total_tokens, status, error_kind,
           http_status, attempts, message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        call.startedAt,
        call.purpose,
        call.kind,
        call.service,
        call.model,
        call.responseModel,
        Math.round(call.durationMs),
        call.promptTokens,
        call.completionTokens,
        call.totalTokens,
        call.status,
        call.errorKind,
        call.httpStatus,
        call.attempts,
        call.message
      )
  }

  /** Newest first. */
  list(limit: number): LlmCallRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM llm_calls ORDER BY id DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[]
    return rows.map((r) => ({
      id: Number(r['id']),
      startedAt: String(r['started_at']),
      purpose: String(r['purpose']),
      kind: r['kind'] as LlmKind,
      service: String(r['service']),
      model: String(r['model']),
      responseModel: (r['response_model'] as string | null) ?? null,
      durationMs: Number(r['duration_ms']),
      promptTokens: nullableNumber(r['prompt_tokens']),
      completionTokens: nullableNumber(r['completion_tokens']),
      totalTokens: nullableNumber(r['total_tokens']),
      status: r['status'] as 'ok' | 'error',
      errorKind: (r['error_kind'] as LlmErrorKind | null) ?? null,
      httpStatus: nullableNumber(r['http_status']),
      attempts: Number(r['attempts']),
      message: (r['message'] as string | null) ?? null
    }))
  }
}

function nullableNumber(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v)
}
