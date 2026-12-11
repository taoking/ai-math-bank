import { useEffect, useState } from 'react'
import type { AppInfo } from '../../../../shared/ipc'
import type { DbStatus } from '../../../../shared/ipc/db'
import type { PdfEngine } from '../../../../shared/ipc/settings'
import { Icon } from '../../components/Icon'
import { useTheme } from '../../components/ThemeProvider'
import { ipcErrorText } from './form'
import type { ToolsState } from './ToolsSection'

/** Smaller settings sections: PDF engine, data, appearance, about. */

function Panel({
  id,
  title,
  aside,
  children
}: {
  id: string
  title: string
  aside?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="flow-panel" id={id} aria-labelledby={`${id}-title`}>
      <header className="flow-head">
        <h2 id={`${id}-title`}>{title}</h2>
        {aside}
      </header>
      <div className="flow-pad">{children}</div>
    </section>
  )
}

// ---------------------------------------------------------------------------

const ENGINES: { id: PdfEngine; label: string; note: string }[] = [
  { id: 'mineru', label: 'MinerU', note: '默认' },
  { id: 'ppstructure', label: 'PP-StructureV3', note: '可选' }
]

export function PdfEngineSection({ id, tools }: { id: string; tools: ToolsState }): React.JSX.Element {
  const [engine, setEngine] = useState<PdfEngine | null>(null)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    window.mathBank
      .invoke('settings:getPdfEngine')
      .then((e) => !cancelled && setEngine(e))
      .catch((err: unknown) => !cancelled && setMessage({ error: true, text: ipcErrorText(err) }))
    return () => {
      cancelled = true
    }
  }, [])

  const ppAvailable =
    tools.status === 'ok' && tools.tools.find((t) => t.id === 'ppstructure')?.check?.status === 'ok'

  const choose = async (next: PdfEngine): Promise<void> => {
    const prev = engine
    setEngine(next)
    try {
      setEngine(await window.mathBank.invoke('settings:setPdfEngine', next))
      setMessage({ error: false, text: '已保存' })
    } catch (err) {
      setEngine(prev)
      setMessage({ error: true, text: `保存失败：${ipcErrorText(err)}` })
    }
  }

  return (
    <Panel id={id} title="PDF 版面引擎" aside={<span className="pill-later">S6 起生效</span>}>
      <fieldset className="flow-fieldset">
        <legend>导入 PDF 时默认使用</legend>
        <div className="settings-choices">
          {ENGINES.map((e) => {
            const disabled = engine === null || (e.id === 'ppstructure' && !ppAvailable && engine !== 'ppstructure')
            return (
              <label key={e.id} className={disabled ? 'choice is-disabled' : 'choice'}>
                <input
                  type="radio"
                  name="pdf-engine"
                  value={e.id}
                  checked={engine === e.id}
                  disabled={disabled}
                  onChange={() => void choose(e.id)}
                />
                {e.label}
                <span className="flow-muted">{e.note}</span>
              </label>
            )
          })}
          {message && (
            <span className={message.error ? 'llm-notice is-error' : 'llm-notice'} role={message.error ? 'alert' : 'status'}>
              {message.text}
            </span>
          )}
        </div>
      </fieldset>
      <p className="flow-muted settings-note">
        {!ppAvailable && 'PP-StructureV3 未检测到时不能选。'}
        本地引擎不可用或某页失败时，自动改用大模型直读页面图，审核台会标出这些题。导入时也可以临时换引擎。
      </p>
    </Panel>
  )
}

// ---------------------------------------------------------------------------

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function DataSection({ id }: { id: string }): React.JSX.Element {
  const [status, setStatus] = useState<DbStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.mathBank
      .invoke('db:status')
      .then((s) => !cancelled && setStatus(s))
      .catch((err: unknown) => !cancelled && setError(ipcErrorText(err)))
    return () => {
      cancelled = true
    }
  }, [])

  const open = (): void => {
    setError(null)
    window.mathBank.invoke('settings:openDataDir').catch((err: unknown) => setError(ipcErrorText(err)))
  }

  return (
    <Panel id={id} title="数据">
      <div className="settings-data-dir">
        <div className="settings-data-dir-text">
          <div className="settings-label">数据目录</div>
          <div className="flow-wrap settings-data-path">{status?.dataDir ?? '…'}</div>
          {status && (
            <div className="flow-muted">
              题库文件 {formatBytes(status.dbSizeBytes)}，结构版本 {status.schemaVersion}
            </div>
          )}
        </div>
        <button type="button" className="btn" onClick={open}>
          在访达 / 资源管理器中打开
        </button>
      </div>
      {error && (
        <p className="llm-notice is-error" role="alert">
          {error}
        </p>
      )}

      <div className="backup-block" aria-disabled="true">
        <div className="backup-title">
          备份与恢复<span className="pill-later">S7 实现</span>
        </div>
        <p className="flow-muted">
          备份包含题库、原始资料、图片和导出记录；API Key 不随备份导出。
        </p>
        <div className="backup-grid">
          <div className="flow-actions">
            <button type="button" className="btn" disabled>
              一键备份
            </button>
            <button type="button" className="btn" disabled>
              从备份恢复
            </button>
          </div>
          <div className="flow-muted">上次备份：—</div>
          <label className="flow-field backup-reminder">
            备份提醒
            <select className="select" disabled defaultValue="7">
              <option value="7">每 7 天</option>
            </select>
          </label>
        </div>
      </div>
    </Panel>
  )
}

// ---------------------------------------------------------------------------

export function AppearanceSection({ id }: { id: string }): React.JSX.Element {
  const { theme, setTheme } = useTheme()
  return (
    <Panel id={id} title="外观">
      <div className="theme-choice" role="group" aria-label="主题">
        <button type="button" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>
          <Icon name="sun" />
          浅色
        </button>
        <button type="button" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>
          <Icon name="moon" />
          深色
        </button>
      </div>
    </Panel>
  )
}

// ---------------------------------------------------------------------------

type InfoState = { status: 'loading' } | { status: 'ok'; info: AppInfo } | { status: 'error'; message: string }

/** "关于": `data-testid="app-info"` is read by `npm run smoke`; keep it. */
export function AboutSection({ id }: { id: string }): React.JSX.Element {
  const [state, setState] = useState<InfoState>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    window.mathBank
      .invoke('app:getInfo')
      .then((info) => {
        if (!cancelled) setState({ status: 'ok', info })
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ status: 'error', message: String(err) })
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <Panel id={id} title="关于">
      {state.status === 'loading' && <p className="flow-muted">正在读取应用信息…</p>}
      {state.status === 'error' && (
        <p className="flow-muted" role="alert">
          读取应用信息失败：{state.message}
        </p>
      )}
      {state.status === 'ok' && (
        <dl className="props" data-testid="app-info">
          <dt>版本</dt>
          <dd data-field="version">{state.info.version}</dd>
          <dt>平台</dt>
          <dd data-field="platform">{state.info.platform}</dd>
          <dt>数据目录</dt>
          <dd data-field="dataDir">{state.info.dataDir}</dd>
        </dl>
      )}
    </Panel>
  )
}
