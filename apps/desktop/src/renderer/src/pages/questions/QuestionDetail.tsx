import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { QuestionVersion, QuestionVersionSummary } from '../../../../shared/ipc/questions'
import type { Question } from '../../../../shared/question'
import { QuestionView } from '../../question/QuestionView'
import { questionAssets } from './questionAssets'
import { ConfirmQuestionAction, DeleteQuestionDialog, QuestionDialog } from './QuestionDialog'
import { errorMessage, fullTime, isRevisionConflict } from './questionForm'
import { AnswerPlaceholder, LaterAction, ReadonlyProperties } from './QuestionProperties'

function VersionPreview({ questionId, version, onClose }: {
  questionId: number
  version: QuestionVersionSummary
  onClose: () => void
}): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<QuestionVersion | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void window.mathBank.invoke('questions:getVersion', questionId, version.id).then((result) => {
      if (!active) return
      if (result) setSnapshot(result)
      else setError('找不到这个历史版本。')
    }).catch((err: unknown) => {
      if (active) setError(errorMessage(err))
    })
    return () => { active = false }
  }, [questionId, version.id])

  return (
    <QuestionDialog title={`历史版本 · ${fullTime.format(new Date(version.createdAt))}`} onClose={onClose}>
      <div className="flow-pad question-version-preview">
        {snapshot && <>
          <QuestionView value={snapshot.snapshot.stem} assets={questionAssets} />
          <ReadonlyProperties question={snapshot.snapshot} />
        </>}
        {!snapshot && !error && <p role="status">正在加载历史版本…</p>}
        {error && <p className="question-error" role="alert">{error}</p>}
      </div>
      <div className="flow-pad flow-actions question-dialog-actions"><button className="btn" type="button" onClick={onClose}>关闭</button></div>
    </QuestionDialog>
  )
}

export function QuestionDetail({ initial }: { initial: Question }): React.JSX.Element {
  const navigate = useNavigate()
  const [question, setQuestion] = useState(initial)
  const [versions, setVersions] = useState<QuestionVersionSummary[] | null>(null)
  const [historyError, setHistoryError] = useState('')
  const [historyAttempt, setHistoryAttempt] = useState(0)
  const [preview, setPreview] = useState<QuestionVersionSummary | null>(null)
  const [restore, setRestore] = useState<QuestionVersionSummary | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    let active = true
    void window.mathBank.invoke('questions:listVersions', question.id).then((result) => {
      if (!active) return
      setVersions(result)
      setHistoryError('')
    }).catch((err: unknown) => {
      if (active) setHistoryError(errorMessage(err))
    })
    return () => { active = false }
  }, [question.id, question.revision, historyAttempt])

  const restoreVersion = async (version: QuestionVersionSummary): Promise<void> => {
    try {
      const restored = await window.mathBank.invoke('questions:restoreVersion', question.id, version.id, question.revision)
      setQuestion(restored)
    } catch (err) {
      if (!isRevisionConflict(err)) throw err
      const current = await window.mathBank.invoke('questions:get', question.id)
      if (!current) throw new Error('找不到这道题，可能已被删除。', { cause: err })
      setQuestion(current)
      throw new Error('这道题已有更新，详情已重新载入。请核对后再恢复。', { cause: err })
    }
  }

  return (
    <main className="page question-page" data-page="question-detail">
      <div className="question-actions">
        <Link className="btn btn-ghost" to="/bank">← 返回题库</Link>
        <div className="flow-actions">
          <LaterAction stage="S5">加入选题篮</LaterAction>
          <LaterAction stage="S4">AI 建议章节 / 标签</LaterAction>
          <button className="btn btn-ghost btn-danger-text" type="button" onClick={() => setDeleting(true)}>删除</button>
          <Link className="btn btn-primary" to={`/questions/${question.id}/edit`}>编辑</Link>
        </div>
      </div>
      <div className="question-columns">
        <div className="flow-stack">
          <section className="flow-panel question-sheet" aria-label="题干">
            <QuestionView value={question.stem} assets={questionAssets} />
          </section>
          <AnswerPlaceholder />
          <section className="flow-panel" aria-label="历史版本">
            <header className="flow-head"><h2>历史版本</h2></header>
            {historyError ? <div className="flow-pad flow-stack">
              <p className="question-error" role="alert">历史版本加载失败。{historyError}</p>
              <div><button className="btn" type="button" onClick={() => setHistoryAttempt((attempt) => attempt + 1)}>重试</button></div>
            </div> : !versions?.length ? <p className="flow-pad flow-muted" role="status">
              {versions ? '暂无历史版本' : '正在加载历史版本…'}
            </p> : <ul className="flow-list question-history">
              {versions.map((version) => (
                <li key={version.id}>
                  <div className="flow-line">
                    <time dateTime={version.createdAt}>{fullTime.format(new Date(version.createdAt))}</time>
                    <span className="flow-muted">版本 {version.revision} · {version.reason === 'restore' ? '恢复前' : '编辑前'}</span>
                  </div>
                  <div className="flow-actions">
                    <button className="btn" type="button" onClick={() => setPreview(version)}>查看</button>
                    <button className="btn" type="button" onClick={() => setRestore(version)}>恢复</button>
                  </div>
                </li>
              ))}
            </ul>}
          </section>
        </div>
        <ReadonlyProperties question={question} />
      </div>
      {preview && <VersionPreview questionId={question.id} version={preview} onClose={() => setPreview(null)} />}
      {restore && <ConfirmQuestionAction title={`恢复到版本 ${restore.revision}？`} description="恢复前会先为当前题目保留一个历史版本。" action="确认恢复"
        onClose={() => setRestore(null)} onConfirm={() => restoreVersion(restore)} />}
      {deleting && <DeleteQuestionDialog id={question.id} onClose={() => setDeleting(false)} onDeleted={() => void navigate('/bank')} />}
    </main>
  )
}
