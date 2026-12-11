import { useEffect, useState } from 'react'
import type { AppInfo } from '../../../shared/ipc'

type InfoState =
  | { status: 'loading' }
  | { status: 'ok'; info: AppInfo }
  | { status: 'error'; message: string }

/**
 * Settings placeholder (T014). The real settings form is T015; for now this
 * shows what is coming and the `app:getInfo` result (npm run smoke reads it).
 */
export function SettingsPage(): React.JSX.Element {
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
    <main className="page flow-page" data-page="settings">
      <div className="flow-stack">
        <div className="later">
          <div className="later-title">
            设置项建设中<span className="pill">S1 设置页</span>
          </div>
          <p>大模型服务、外部工具检测、数据目录和外观设置将在这里配置。浅色、深色主题现在可在侧栏底部切换。</p>
        </div>

        <section className="flow-panel" aria-labelledby="about-title">
          <header className="flow-head">
            <h2 id="about-title">关于</h2>
          </header>
          <div className="flow-pad">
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
          </div>
        </section>
      </div>
    </main>
  )
}
