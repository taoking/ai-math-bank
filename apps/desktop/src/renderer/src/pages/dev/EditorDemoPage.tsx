import { useEffect, useState } from 'react'
import type { QuestionContent } from '../../../../shared/question'
import { useTheme } from '../../components/ThemeProvider'
import { createMemoryAssetPort, QuestionEditor, QuestionView } from '../../question'
import { sampleQuestion } from '../../question/sample'
import { drawNumberLinePng } from './demoFigure'
import './dev.css'

/**
 * Hidden developer page (#/dev/editor, not in the sidebar): the question
 * editor with an in-memory AssetPort, the read-only view of the same content
 * and its JSON. Preloaded with a question that uses every node of format v1.
 */
export function EditorDemoPage(): React.JSX.Element {
  const { theme, setTheme } = useTheme()
  const [assets] = useState(createMemoryAssetPort)
  const [content, setContent] = useState<QuestionContent | null>(null)
  const [initial, setInitial] = useState<QuestionContent | null>(null)
  const [showJson, setShowJson] = useState(false)

  useEffect(() => {
    let cancelled = false
    drawNumberLinePng()
      .then((bytes) => assets.importBytes(bytes, 'image/png'))
      .then((figureId) => {
        if (cancelled) return
        const sample = sampleQuestion(figureId)
        setInitial(sample)
        setContent(sample)
      })
      .catch((err: unknown) => console.error('demo figure failed', err))
    return () => {
      cancelled = true
    }
  }, [assets])

  return (
    <div className="dev-page" data-testid="editor-demo">
      <header className="dev-head">
        <h1 className="page-title">题目编辑器</h1>
        <span className="pill-later">开发演示 · 内存资源，不保存</span>
        <span className="dev-spacer" />
        <button type="button" className="btn" disabled={!initial} onClick={() => initial && setContent(initial)}>
          恢复示例题
        </button>
        <div className="segmented" role="group" aria-label="主题">
          <button type="button" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>
            浅色
          </button>
          <button type="button" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>
            深色
          </button>
        </div>
      </header>
      {content ? (
        <div className="dev-grid">
          <section className="dev-card dev-editor" aria-label="编辑">
            <QuestionEditor value={content} onChange={setContent} assets={assets} label="题干" />
          </section>
          <section className="dev-side">
            <div className="dev-card">
              <div className="flow-head">
                <h2>只读渲染</h2>
                <span className="flow-muted">QuestionView，详情页与列表共用</span>
              </div>
              <div className="dev-view">
                <QuestionView value={content} assets={assets} />
              </div>
            </div>
            <div className="dev-card">
              <div className="flow-head">
                <h2>内容 JSON</h2>
                <button type="button" className="btn btn-ghost" onClick={() => setShowJson((v) => !v)}>
                  {showJson ? '收起' : '展开'}
                </button>
              </div>
              {showJson && <pre className="dev-json">{JSON.stringify(content, null, 2)}</pre>}
            </div>
          </section>
        </div>
      ) : (
        <p className="dev-loading">正在准备示例题…</p>
      )}
    </div>
  )
}
