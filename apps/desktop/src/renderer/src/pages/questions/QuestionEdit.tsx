import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { Question } from '../../../../shared/question'
import { QuestionEditor } from '../../question/QuestionEditor'
import { questionAssets } from './questionAssets'
import { ConfirmQuestionAction, QuestionDialog } from './QuestionDialog'
import { shortTime } from './questionForm'
import { AnswerPlaceholder, EditableProperties, LaterAction } from './QuestionProperties'
import { useQuestionAutosave } from './useQuestionAutosave'
import { useSaveBeforeLeaving } from './useSaveBeforeLeaving'

export function QuestionEdit({ initial, onReload }: {
  initial: Question
  onReload: () => Promise<void>
}): React.JSX.Element {
  const navigate = useNavigate()
  const { draft, change, status, flush, hasPending, stopForContentError, discard } = useQuestionAutosave(initial)
  const [confirmReload, setConfirmReload] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const { confirmation, stay, discardAndLeave } = useSaveBeforeLeaving({ hasPending, flush, discard })

  const statusText = {
    saved: status.kind === 'saved' ? `已保存 · ${shortTime.format(new Date(status.updatedAt))}` : '',
    saving: '保存中…',
    failed: '保存失败（可重试）',
    invalid: '当前改动无法保存',
    conflict: '保存冲突',
    'load-error': '题干无法载入，自动保存已停用'
  }[status.kind]

  return (
    <main className="page question-edit-page" data-page="question-edit">
      <div className="question-actions">
        <Link className="btn btn-ghost" to={`/questions/${initial.id}`}>← 返回详情</Link>
      </div>
      <div className="question-columns question-edit-columns">
        <div className="question-edit-main">
          <section className="flow-panel question-editor-panel" aria-label="题干">
            <QuestionEditor value={initial.stem} assets={questionAssets} label="题干"
              onChange={(stem) => change({ stem })} onContentError={stopForContentError} />
          </section>
          <AnswerPlaceholder />
        </div>
        <EditableProperties draft={draft} onChange={change} disabled={status.kind === 'load-error'} />
      </div>
      <footer className="question-save-bar">
        <div className="question-save-message">
          <div className="flow-actions">
            <span className={`question-save-state is-${status.kind}`} role="status">{statusText}</span>
            {status.kind === 'failed' && <button className="btn" type="button" onClick={() => void flush()}>重试保存</button>}
            {'message' in status && <button className="btn" type="button" onClick={() => setConfirmReload(true)}>重新载入</button>}
            {'message' in status && status.kind !== 'load-error' && (
              <button className="btn btn-ghost" type="button" onClick={() => setConfirmDiscard(true)}>放弃改动</button>
            )}
          </div>
          {'message' in status && <p className="question-error" role="alert">{status.message}</p>}
        </div>
        <LaterAction stage="S5">预览导出效果</LaterAction>
      </footer>
      {confirmReload && <ConfirmQuestionAction title="重新载入题目？" action="确认重新载入"
        description={hasPending() ? '将从题库读取最新版本，未保存的改动会丢失。' : '将从题库读取最新版本。'}
        onClose={() => setConfirmReload(false)} onConfirm={onReload} />}
      {confirmDiscard && <ConfirmQuestionAction title="放弃未保存的改动？" action="放弃并返回题库" danger
        description="此前已保存的内容会保留。" onClose={() => setConfirmDiscard(false)} onConfirm={async () => {
          discard()
          await navigate('/bank')
        }} />}
      {confirmation && <QuestionDialog title="题目改动未能保存" onClose={stay}>
        <div className="flow-pad flow-stack">
          {'message' in status && <p className="question-error">{status.message}</p>}
          <p>放弃后，本次未保存的改动会丢失。</p>
          <div className="flow-actions question-dialog-actions">
            <button className="btn" type="button" onClick={stay}>返回修改</button>
            <button className="btn btn-danger" type="button" onClick={discardAndLeave}>
              {confirmation === 'window' ? '放弃改动并关闭' : '放弃改动并离开'}
            </button>
          </div>
        </div>
      </QuestionDialog>}
    </main>
  )
}
