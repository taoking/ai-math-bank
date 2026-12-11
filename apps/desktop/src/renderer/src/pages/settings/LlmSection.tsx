import { useCallback, useEffect, useState } from 'react'
import type {
  ApiKeySlot,
  LlmCallRecord,
  LlmPresetId,
  LlmProbeResult,
  LlmSettingsView,
  LlmStatus
} from '../../../../shared/ipc/settings'
import { LLM_PRESETS, LLM_PRESET_IDS, applyLlmPreset } from '../../../../shared/llmPresets'
import {
  KEEP_ALL_KEYS,
  buildSaveInput,
  draftProblems,
  formatDuration,
  formatTime,
  formatUsage,
  fromDraft,
  ipcErrorText,
  isDirty,
  purposeLabel,
  switchPreset,
  toDraft,
  type KeyDraft,
  type KeyDrafts,
  type LlmDraft
} from './form'
import { KeyField } from './KeyField'

const CALL_LIMIT = 10

type Notice = { tone: 'ok' | 'error'; text: string } | null

/** "大模型服务" block (P10, design §6.2). */
export function LlmSection({ id }: { id: string }): React.JSX.Element {
  const [view, setView] = useState<LlmSettingsView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [draft, setDraft] = useState<LlmDraft | null>(null)
  const [keys, setKeys] = useState<KeyDrafts>(KEEP_ALL_KEYS)
  const [calls, setCalls] = useState<LlmCallRecord[] | null>(null)
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)
  const [notice, setNotice] = useState<Notice>(null)

  const loadCalls = useCallback(() => {
    window.mathBank
      .invoke('settings:listLlmCalls', CALL_LIMIT)
      .then(setCalls)
      .catch(() => setCalls([]))
  }, [])

  useEffect(() => {
    let cancelled = false
    window.mathBank
      .invoke('settings:getLlm')
      .then((v) => {
        if (cancelled) return
        setView(v)
        setDraft(toDraft(v.config))
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(ipcErrorText(err))
      })
    loadCalls()
    return () => {
      cancelled = true
    }
  }, [loadCalls])

  if (!view || !draft) {
    return (
      <section className="flow-panel" id={id} aria-labelledby={`${id}-title`}>
        <header className="flow-head">
          <h2 id={`${id}-title`}>大模型服务</h2>
        </header>
        <div className="flow-pad">
          {loadError ? (
            <p className="flow-note is-warning" role="alert">
              读取大模型设置失败：{loadError}
            </p>
          ) : (
            <p className="flow-muted">正在读取设置…</p>
          )}
        </div>
      </section>
    )
  }

  const saved = view.config
  const dirty = isDirty(draft, saved, keys)
  const preset = LLM_PRESETS[draft.preset]

  const edit = (patch: Partial<LlmDraft>): void => {
    setDraft({ ...draft, ...patch })
    setNotice(null)
  }
  const editKey = (slot: ApiKeySlot) => (next: KeyDraft) => {
    setKeys({ ...keys, [slot]: next })
    setNotice(null)
  }
  const choosePreset = (presetId: LlmPresetId): void => {
    setDraft(switchPreset(draft, saved, presetId))
    setNotice(null)
  }
  const recommend = (): void => {
    setDraft(toDraft(applyLlmPreset(fromDraft(draft, saved), draft.preset)))
    setNotice({ tone: 'ok', text: '已填入推荐值（GLM-5.4、温度 0、推理档位 low），保存后生效' })
  }

  const save = async (): Promise<void> => {
    const problems = draftProblems(draft, keys)
    if (problems.length > 0) {
      setNotice({ tone: 'error', text: problems.join('；') })
      return
    }
    const input = buildSaveInput(draft, saved, keys)
    if (!input.config && !input.keys) {
      setNotice({ tone: 'ok', text: '没有需要保存的修改' })
      return
    }
    setBusy('save')
    try {
      const next = await window.mathBank.invoke('settings:saveLlm', input)
      setView(next)
      setDraft(toDraft(next.config))
      // Drop typed keys: plaintext must not stay in page state after saving.
      setKeys(KEEP_ALL_KEYS)
      setNotice({ tone: 'ok', text: '已保存' })
    } catch (err) {
      setNotice({ tone: 'error', text: `保存失败：${ipcErrorText(err)}` })
    } finally {
      setBusy(null)
    }
  }

  const test = async (): Promise<void> => {
    setBusy('test')
    setNotice(null)
    try {
      await window.mathBank.invoke('settings:testLlm')
      setView(await window.mathBank.invoke('settings:getLlm'))
    } catch (err) {
      setNotice({ tone: 'error', text: `测试失败：${ipcErrorText(err)}` })
    } finally {
      setBusy(null)
      loadCalls()
    }
  }

  const reasoningValue = draft.reasoningEffort
  const reasoningOptions = preset.reasoningOptions

  return (
    <section className="flow-panel" id={id} aria-labelledby={`${id}-title`}>
      <header className="flow-head">
        <h2 id={`${id}-title`}>大模型服务</h2>
        <span className="flow-muted">OpenAI 兼容接口，文字切题和图片识别共用</span>
      </header>

      <div className="flow-pad llm-body">
        <StatusBar status={view.status} />

        <div className="llm-preset">
          <label className="flow-field">
            服务商预设
            <select
              className="select"
              value={draft.preset}
              onChange={(e) => choosePreset(e.target.value as LlmPresetId)}
            >
              {LLM_PRESET_IDS.map((pid) => (
                <option key={pid} value={pid}>
                  {LLM_PRESETS[pid].label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn" onClick={recommend}>
            一键配置推荐
          </button>
          <p className="flow-muted llm-preset-note">
            {draft.preset === 'custom'
              ? '自定义：接入点、模型名和推理档位全部手填。'
              : `选中后填入该服务的接入点和推荐模型，不动 Key。${preset.unverified ? '接入点和推理档位写法待正式开通时核实。' : ''}`}
          </p>
        </div>

        <div className="flow-grid llm-grid">
          <label className="flow-field settings-span-2">
            接入点
            <input
              className="input"
              type="url"
              spellCheck={false}
              placeholder="https://…/v1"
              value={draft.baseUrl}
              onChange={(e) => edit({ baseUrl: e.target.value })}
            />
          </label>
          <KeyField
            label="API Key"
            state={view.keys.general}
            draft={keys.general}
            onChange={editKey('general')}
            storageAvailable={view.keyStorageAvailable}
          />
          <label className="flow-field">
            文本模型
            <input
              className="input"
              spellCheck={false}
              placeholder="glm-5.4"
              value={draft.textModel}
              onChange={(e) => edit({ textModel: e.target.value })}
            />
          </label>
          <label className="flow-field">
            视觉模型（图片识别，需支持看图）
            <input
              className="input"
              spellCheck={false}
              placeholder="glm-5.4"
              value={draft.visionModel}
              onChange={(e) => edit({ visionModel: e.target.value })}
            />
          </label>
          <label className="flow-field">
            温度
            <input
              className="input"
              inputMode="decimal"
              value={draft.temperature}
              onChange={(e) => edit({ temperature: e.target.value })}
            />
          </label>
          <label className="flow-field">
            推理档位
            {reasoningOptions.length > 0 ? (
              <select
                className="select"
                value={reasoningValue}
                onChange={(e) => edit({ reasoningEffort: e.target.value })}
              >
                {!reasoningOptions.includes(reasoningValue) && (
                  <option value={reasoningValue}>{reasoningValue === '' ? '不传' : reasoningValue}</option>
                )}
                {reasoningOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                spellCheck={false}
                placeholder="留空则不传"
                value={reasoningValue}
                onChange={(e) => edit({ reasoningEffort: e.target.value })}
              />
            )}
          </label>
          <p className="flow-muted llm-hint">
            推理档位越高越慢；GLM-5.4 用 low 即可。
          </p>
        </div>

        <p className="flow-muted">
          {view.keyStorageAvailable
            ? 'Key 用系统钥匙串 / 凭据管理器保护加密保存，不进题库、日志和备份；保存后只显示掩码。'
            : '这台电脑的系统不能加密，暂时无法保存 Key。'}
        </p>

        <Optional
          title="视觉识别独立配置"
          hint={<span className="flow-muted">可选，留空复用通用配置</span>}
          initiallyOpen={hasValue(saved.visionBaseUrl) || view.keys.vision.status !== 'unset'}
        >
            <p className="flow-muted">
              只影响带图片的识别（公式图片、PDF 页面），不影响文字切题。想让图片识别走另一家服务时填写。
            </p>
            <div className="flow-grid">
              <label className="flow-field">
                视觉接入点
                <input
                  className="input"
                  type="url"
                  spellCheck={false}
                  placeholder="留空复用通用配置"
                  value={draft.visionBaseUrl}
                  onChange={(e) => edit({ visionBaseUrl: e.target.value })}
                />
              </label>
              <KeyField
                label="视觉 API Key"
                state={view.keys.vision}
                draft={keys.vision}
                onChange={editKey('vision')}
                emptyPlaceholder="留空复用通用配置"
                storageAvailable={view.keyStorageAvailable}
              />
            </div>
        </Optional>

        <Optional
          title="图片重画"
          hint={<span className="pill-later">后期功能，现在只保存</span>}
          initiallyOpen={
            hasValue(saved.imageEditModel) || hasValue(saved.imageEditBaseUrl) || view.keys.imageEdit.status !== 'unset'
          }
        >
            <p className="flow-muted">用于以后把模糊的配图重画清楚。地址、Key 留空复用通用配置。</p>
            <div className="flow-grid">
              <label className="flow-field">
                图片重画模型
                <input
                  className="input"
                  spellCheck={false}
                  value={draft.imageEditModel}
                  onChange={(e) => edit({ imageEditModel: e.target.value })}
                />
              </label>
              <label className="flow-field">
                图片重画地址
                <input
                  className="input"
                  type="url"
                  spellCheck={false}
                  placeholder="留空复用通用配置"
                  value={draft.imageEditBaseUrl}
                  onChange={(e) => edit({ imageEditBaseUrl: e.target.value })}
                />
              </label>
              <KeyField
                label="图片重画 API Key"
                state={view.keys.imageEdit}
                draft={keys.imageEdit}
                onChange={editKey('imageEdit')}
                emptyPlaceholder="留空复用通用配置"
                storageAvailable={view.keyStorageAvailable}
              />
            </div>
        </Optional>

        <div className="llm-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => void save()}
          >
            {busy === 'save' ? '正在保存…' : '保存设置'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== null || dirty}
            title={dirty ? '测试用已保存的设置，请先保存' : undefined}
            onClick={() => void test()}
          >
            {busy === 'test' ? '正在测试…' : '测试连接'}
          </button>
          {dirty && busy === null && !notice && <span className="flow-muted">有未保存的修改</span>}
          {notice && (
            <span
              className={notice.tone === 'error' ? 'llm-notice is-error' : 'llm-notice'}
              role={notice.tone === 'error' ? 'alert' : 'status'}
            >
              {notice.text}
            </span>
          )}
        </div>

        {view.status.lastTest && (
          <div className="probe-list" aria-label="测试连接结果">
            <div className="probe-head flow-muted">
              上次测试 {formatTime(view.status.lastTest.testedAt)}
            </div>
            <ProbeRow label="文本模型" probe={view.status.lastTest.text} />
            <ProbeRow label="视觉模型" probe={view.status.lastTest.vision} />
          </div>
        )}
      </div>

      <CallTable calls={calls} />
    </section>
  )
}

function hasValue(s: string): boolean {
  return s.trim() !== ''
}

/** Status bar text: the service message carries the reason; titles stay short. */
function statusText(status: LlmStatus): { title: string; detail: string } {
  // Extra note the service appends after its base message, e.g. "（图片重画 Key 无法读取，请重新填写）".
  const extraAfter = (base: string): string | undefined =>
    status.message.startsWith(base) ? /^（(.+)）$/.exec(status.message.slice(base.length))?.[1] : undefined
  switch (status.state) {
    case 'ready':
      return {
        title: '已就绪（文本 + 视觉）',
        detail: extraAfter('已就绪（文本 + 视觉）') ?? '文字切题和图片识别都可以使用。'
      }
    case 'untested':
      return {
        title: '已配置，未测试连接',
        detail: extraAfter('已配置，未测试连接') ?? '点"测试连接"确认 Key 和模型可用。'
      }
    case 'unconfigured':
      return { title: '未配置', detail: status.message.replace(/^未配置：/, '') }
    case 'failed':
      return { title: '上次测试失败', detail: status.message.replace(/^上次测试失败。/, '') }
  }
}

function StatusBar({ status }: { status: LlmStatus }): React.JSX.Element {
  const { title, detail } = statusText(status)
  return (
    <div className={`llm-status is-${status.state}`} role="status" data-testid="llm-status">
      <span className="llm-status-mark" aria-hidden="true" />
      <div>
        <div className="llm-status-title">{title}</div>
        <div className="llm-status-text">{detail}</div>
      </div>
    </div>
  )
}

/** Collapsible optional block. Open state is local so typing never collapses it. */
function Optional({
  title,
  hint,
  initiallyOpen,
  children
}: {
  title: string
  hint: React.ReactNode
  initiallyOpen: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <details className="llm-optional" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="llm-optional-title">{title}</span>
        {hint}
      </summary>
      <div className="llm-optional-body">{children}</div>
    </details>
  )
}

function ProbeRow({ label, probe }: { label: string; probe: LlmProbeResult }): React.JSX.Element {
  return (
    <div className="probe-row">
      <span className="probe-label">{label}</span>
      <span className={probe.ok ? 'flow-status is-complete' : 'flow-status is-error'}>
        {probe.ok ? '成功' : '失败'}
      </span>
      <span className="probe-model">
        {probe.model || '—'}
        {probe.service && <span className="flow-muted"> @ {probe.service}</span>}
      </span>
      <span className="flow-muted flow-data">{formatDuration(probe.durationMs)}</span>
      <span className="probe-message">{probe.message}</span>
    </div>
  )
}

function CallTable({ calls }: { calls: LlmCallRecord[] | null }): React.JSX.Element {
  return (
    <div className="settings-calls">
      <div className="settings-calls-head">
        <h3>最近调用记录</h3>
        <span className="flow-muted">最近 {CALL_LIMIT} 次，用量为输入 / 输出 token</span>
      </div>
      {calls === null ? (
        <p className="flow-muted settings-calls-empty">正在读取…</p>
      ) : calls.length === 0 ? (
        <p className="flow-muted settings-calls-empty">还没有调用记录。测试连接后会出现在这里。</p>
      ) : (
        <div className="settings-calls-scroll">
          <table className="flow-table settings-calls-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>用途</th>
                <th>服务</th>
                <th>模型</th>
                <th className="num">耗时</th>
                <th className="num">用量</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {calls.map((c) => (
                <tr key={c.id}>
                  <td className="flow-data">{formatTime(c.startedAt)}</td>
                  <td>{purposeLabel(c.purpose)}</td>
                  <td className="flow-wrap">{c.service || '—'}</td>
                  <td className="flow-wrap">
                    {c.model}
                    {c.responseModel && c.responseModel !== c.model && (
                      <span className="flow-muted">（{c.responseModel}）</span>
                    )}
                  </td>
                  <td className="num flow-data">{formatDuration(c.durationMs)}</td>
                  <td className="num flow-data">{formatUsage(c)}</td>
                  <td>
                    <span
                      className={c.status === 'ok' ? 'flow-status is-complete' : 'flow-status is-error'}
                      title={c.message ?? undefined}
                    >
                      {c.status === 'ok' ? '成功' : '失败'}
                      {c.attempts > 1 ? `（${c.attempts} 次）` : ''}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
