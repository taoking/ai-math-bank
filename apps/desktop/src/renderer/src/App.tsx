import { useEffect, useState } from 'react'
import type { AppInfo } from '../../shared/ipc'

type State =
  | { status: 'loading' }
  | { status: 'ok'; info: AppInfo }
  | { status: 'error'; message: string }

/** Placeholder page (T010): shows the result of the `app:getInfo` IPC command. */
export function App(): React.JSX.Element {
  const [state, setState] = useState<State>({ status: 'loading' })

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
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 32 }}>
      <h1>MathBank</h1>
      {state.status === 'loading' && <p>加载中…</p>}
      {state.status === 'error' && <p role="alert">读取应用信息失败：{state.message}</p>}
      {state.status === 'ok' && (
        <dl data-testid="app-info">
          <dt>版本</dt>
          <dd data-field="version">{state.info.version}</dd>
          <dt>平台</dt>
          <dd data-field="platform">{state.info.platform}</dd>
          <dt>数据目录</dt>
          <dd data-field="dataDir">{state.info.dataDir}</dd>
        </dl>
      )}
    </main>
  )
}
