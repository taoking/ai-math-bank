import type { Database } from '../db'
import type { ImportFileKey, ImportRequest, ImportRequestChange, ImportRequestKey, ImportRequestStatus } from './storeTypes'

const REQUEST_COLUMNS = `batch_id AS batchId, file_id AS fileId, stage, unit_key AS unitKey,
  input_digest AS inputDigest, status, attempt, provider_request_id AS providerRequestId,
  result_ref AS resultRef, error, updated_at AS updatedAt`
const REQUEST_KEY = 'batch_id = ? AND file_id = ? AND stage = ? AND unit_key = ? AND input_digest = ?'

function requestParams({ batchId, fileId, stage, unitKey, inputDigest }: ImportRequestKey) {
  return [batchId, fileId, stage, unitKey, inputDigest] as const
}

const TRANSITIONS: Record<ImportRequestStatus, readonly ImportRequestChange['status'][]> = {
  prepared: ['sent'],
  sent: ['unknown', 'failed', 'succeeded'],
  unknown: ['failed', 'succeeded'],
  failed: ['sent'],
  succeeded: []
}

/** Stores request identities and state without persisting credentials or prompts. */
export class ImportRequestStore {
  constructor(private readonly db: Database) {}

  ensure(key: ImportRequestKey): ImportRequest {
    this.db.prepare(`
      INSERT INTO import_requests (batch_id, file_id, stage, unit_key, input_digest, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (batch_id, file_id, stage, unit_key, input_digest) DO NOTHING
    `).run(...requestParams(key), new Date().toISOString())
    const request = this.get(key)
    if (!request) throw new Error('Import request could not be recorded')
    return request
  }

  get(key: ImportRequestKey): ImportRequest | null {
    const row = this.db.prepare(`SELECT ${REQUEST_COLUMNS} FROM import_requests WHERE ${REQUEST_KEY}`)
      .get(...requestParams(key)) as ImportRequest | undefined
    return row ?? null
  }

  list({ batchId, fileId }: ImportFileKey): ImportRequest[] {
    return this.db.prepare(`
      SELECT ${REQUEST_COLUMNS} FROM import_requests WHERE batch_id = ? AND file_id = ?
      ORDER BY stage, unit_key, input_digest
    `).all(batchId, fileId) as unknown as ImportRequest[]
  }

  /**
   * Claim a send before calling the provider. Only a definitive failure may be sent again.
   * The queue reconciles a request whose outcome is unknown before marking it failed or succeeded.
   * A stale status or attempt returns null and cannot overwrite newer state.
   */
  transition(key: ImportRequestKey, change: ImportRequestChange): ImportRequest | null {
    const { expected, status, providerRequestId } = change
    if (!TRANSITIONS[expected.status].includes(status)) {
      throw new Error(`Invalid import request transition ${expected.status} -> ${status}`)
    }
    const row = this.db.prepare(`
      UPDATE import_requests SET status = ?, attempt = ?,
        provider_request_id = CASE WHEN ? = 'sent' THEN ? ELSE coalesce(?, provider_request_id) END,
        result_ref = ?, error = ?, updated_at = ?
      WHERE ${REQUEST_KEY} AND status = ? AND attempt = ?
      RETURNING ${REQUEST_COLUMNS}
    `).get(
      status, expected.attempt + Number(status === 'sent'), status, providerRequestId ?? null, providerRequestId ?? null,
      'resultRef' in change ? change.resultRef : null, 'error' in change ? change.error : null,
      new Date().toISOString(), ...requestParams(key), expected.status, expected.attempt
    ) as ImportRequest | undefined
    return row ?? null
  }
}
