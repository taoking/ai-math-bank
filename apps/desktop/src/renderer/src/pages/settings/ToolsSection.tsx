import { useEffect, useState } from 'react'
import type { ToolCheck, ToolId, ToolInfo } from '../../../../shared/ipc/settings'
import { formatTime, ipcErrorText } from './form'

/** Detection results are stored; also used by the PDF engine section. */
export type ToolsState = { status: 'loading' } | { status: 'ok'; tools: ToolInfo[] } | { status: 'error'; message: string }

/**
 * Tool list shared by "外部工具" and "PDF 版面引擎" (which disables
 * PP-StructureV3 when it is not available). Loads stored results and runs a
 * first detection for tools never checked on this computer.
 */
export function useTools(): {
  state: ToolsState
  busy: ReadonlySet<ToolId | 'all'>
  run: (key: ToolId | 'all', action: () => Promise<ToolInfo[] | ToolInfo | null>) => Promise<void>
  error: string | null
} {
  const [state, setState] = useState<ToolsState>({ status: 'loading' })
  const [busy, setBusy] = useState<ReadonlySet<ToolId | 'all'>>(new Set())
  const [error, setError] = useState<string | null>(null)

  const merge = (result: ToolInfo[] | ToolInfo | null): void => {
    if (!result) return
    const updates = Array.isArray(result) ? result : [result]
    setState((prev) => {
      const base = prev.status === 'ok' ? prev.tools : updates
      return { status: 'ok', tools: base.map((t) => updates.find((u) => u.id === t.id) ?? t) }
    })
  }

  const run = async (key: ToolId | 'all', action: () => Promise<ToolInfo[] | ToolInfo | null>): Promise<void> => {
    setBusy((b) => new Set(b).add(key))
    setError(null)
    try {
      merge(await action())
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy((b) => {
        const next = new Set(b)
        next.delete(key)
        return next
      })
    }
  }

  useEffect(() => {
    let cancelled = false
    window.mathBank
      .invoke('settings:getTools')
      .then(async (tools) => {
        if (cancelled) return
        setState({ status: 'ok', tools })
        if (tools.some((t) => t.check === null)) {
          setBusy(new Set(['all']))
          try {
            const detected = await window.mathBank.invoke('settings:detectTools')
            if (!cancelled) setState({ status: 'ok', tools: detected })
          } catch (err) {
            if (!cancelled) setError(ipcErrorText(err))
          } finally {
            if (!cancelled) setBusy(new Set())
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ status: 'error', message: ipcErrorText(err) })
      })
    return () => {
      cancelled = true
    }
  }, [])

  return { state, busy, run, error }
}

const STATUS_CHIP: Record<ToolCheck['status'], { cls: string; text: string }> = {
  ok: { cls: 'flow-status is-complete', text: '可用' },
  not_found: { cls: 'flow-status is-warning', text: '未找到' },
  error: { cls: 'flow-status is-error', text: '运行出错' }
}

export function ToolsSection({ id, tools }: { id: string; tools: ReturnType<typeof useTools> }): React.JSX.Element {
  const { state, busy, run, error } = tools
  const allBusy = busy.has('all')

  return (
    <section className="flow-panel" id={id} aria-labelledby={`${id}-title`}>
      <header className="flow-head">
        <h2 id={`${id}-title`}>外部工具</h2>
        <button
          type="button"
          className="btn"
          disabled={state.status !== 'ok' || busy.size > 0}
          onClick={() => void run('all', () => window.mathBank.invoke('settings:detectTools'))}
        >
          {allBusy ? '正在检测…' : '全部重新检测'}
        </button>
      </header>
      {state.status === 'loading' && <p className="flow-pad flow-muted">正在读取…</p>}
      {state.status === 'error' && (
        <p className="flow-pad" role="alert">
          读取工具状态失败：{state.message}
        </p>
      )}
      {state.status === 'ok' && (
        <ul className="flow-list tool-list">
          {state.tools.map((tool) => (
            <ToolRow
              key={tool.id}
              tool={tool}
              busy={allBusy || busy.has(tool.id)}
              locked={busy.size > 0}
              onDetect={() => void run(tool.id, () => window.mathBank.invoke('settings:detectTools', tool.id))}
              onChoose={() => void run(tool.id, () => window.mathBank.invoke('settings:chooseToolPath', tool.id))}
              onReset={() => void run(tool.id, () => window.mathBank.invoke('settings:setToolPath', tool.id, null))}
            />
          ))}
        </ul>
      )}
      {error && (
        <p className="flow-pad tool-error" role="alert">
          操作失败：{error}
        </p>
      )}
    </section>
  )
}

function ToolRow({
  tool,
  busy,
  locked,
  onDetect,
  onChoose,
  onReset
}: {
  tool: ToolInfo
  busy: boolean
  locked: boolean
  onDetect: () => void
  onChoose: () => void
  onReset: () => void
}): React.JSX.Element {
  const check = tool.check
  const chip = busy
    ? { cls: 'flow-status is-active', text: '检测中…' }
    : check
      ? STATUS_CHIP[check.status]
      : { cls: 'flow-status', text: '未检测' }
  return (
    <li className="tool-row" data-tool={tool.id}>
      <div className="tool-name">
        <h3>
          {tool.label}
          {tool.optional && <span className="meta-chip">可选</span>}
        </h3>
        <p className="flow-muted">{tool.usedFor}</p>
      </div>
      <div className="tool-state">
        <div className="flow-line">
          <span className={chip.cls} role="status">
            {chip.text}
          </span>
          {check?.version && <span className="flow-data">版本 {check.version}</span>}
          {check && check.status === 'ok' && !check.version && <span className="flow-muted">版本未知</span>}
        </div>
        <p className="tool-path flow-wrap">
          {check?.path ?? tool.manualPath ?? '—'}
          <span className="flow-muted">（{tool.manualPath ? '手动指定' : '自动检测'}）</span>
        </p>
        {check && check.status !== 'ok' && <p className="flow-muted">{check.message}</p>}
        {check && <p className="flow-muted tool-time">检测于 {formatTime(check.checkedAt)}</p>}
      </div>
      <div className="flow-actions tool-actions">
        <button type="button" className="btn" disabled={locked} onClick={onDetect}>
          重新检测
        </button>
        <button type="button" className="btn" disabled={locked} onClick={onChoose}>
          手动指定…
        </button>
        {tool.manualPath && (
          <button type="button" className="btn btn-ghost" disabled={locked} onClick={onReset}>
            恢复自动
          </button>
        )}
      </div>
    </li>
  )
}
