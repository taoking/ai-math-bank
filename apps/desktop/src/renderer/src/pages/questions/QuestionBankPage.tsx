import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { QuestionPage } from '../../../../shared/ipc/questions'
import { emptyContent } from '../../question/content'
import { QuestionView } from '../../question/QuestionView'
import { questionAssets } from './questionAssets'
import { DeleteQuestionDialog } from './QuestionDialog'
import { DIFFICULTY_LABELS, errorMessage, GRADE_LABELS, TYPE_LABELS } from './questionForm'
import { LaterAction } from './QuestionProperties'

const PAGE_SIZE = 20

export function QuestionBankPage(): React.JSX.Element {
  const navigate = useNavigate()
  const [items, setItems] = useState<QuestionPage['items']>([])
  const [nextOffset, setNextOffset] = useState<number | null>(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [createError, setCreateError] = useState('')
  const [creating, setCreating] = useState(false)
  const [deleteId, setDeleteId] = useState<number | null>(null)

  const load = useCallback((offset: number, ignore: () => boolean = () => false): void => {
    void window.mathBank.invoke('questions:list', { limit: PAGE_SIZE, offset }).then((page) => {
      if (ignore()) return
      setItems((current) => offset === 0 ? page.items : [
        ...current,
        ...page.items.filter((item) => !current.some((listed) => listed.id === item.id))
      ])
      setNextOffset(page.nextOffset)
    }).catch((err: unknown) => {
      if (!ignore()) setError(errorMessage(err))
    }).finally(() => {
      if (!ignore()) setLoading(false)
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    load(0, () => cancelled)
    return () => { cancelled = true }
  }, [load])

  const loadMore = (): void => {
    if (nextOffset === null) return
    setLoading(true)
    setError('')
    load(nextOffset)
  }

  const createQuestion = async (): Promise<void> => {
    setCreating(true)
    setCreateError('')
    try {
      const question = await window.mathBank.invoke('questions:create', { stem: emptyContent(), type: 'solve' })
      void navigate(`/questions/${question.id}/edit`)
    } catch (err) {
      setCreateError(errorMessage(err))
      setCreating(false)
    }
  }

  const newButton = (primary: boolean): React.JSX.Element => <button
    type="button" className={`btn${primary ? ' btn-primary' : ''}`} disabled={creating} onClick={() => void createQuestion()}
  >{creating ? '正在新建…' : '新建题目'}</button>

  return (
    <main className="page question-page" data-page="bank">
      <div className="question-bank">
        <div className="question-actions">
          <div className="flow-muted">最近更新在前</div>
          {newButton(true)}
        </div>
        {createError && <p className="question-error" role="alert">新建失败。{createError}</p>}
        {!loading && !error && items.length === 0 && (
          <section className="state">
            <h2 className="empty-title">题库还没有题目</h2>
            <p className="empty-text">新建一道题，录入题干和属性。</p>
            <div className="state-actions">{newButton(false)}</div>
          </section>
        )}
        <ul className="question-cards">
          {items.map((question) => (
            <li className="flow-panel question-card" key={question.id}>
              <header className="question-card-meta">
                <span className="flow-status is-active">{TYPE_LABELS[question.type]}</span>
                <span className="flow-muted">难度 {question.difficulty === null ? '未设置' : DIFFICULTY_LABELS[question.difficulty - 1]}</span>
                {question.grades.map((grade) => <span className="meta-chip" key={grade}>{GRADE_LABELS[grade]}</span>)}
                {question.tags.map((tag) => <span className="meta-chip" key={`tag:${tag}`}>{tag}</span>)}
                {question.sourceLabel && <span className="question-source">{question.sourceLabel}</span>}
              </header>
              <Link className="question-card-stem" to={`/questions/${question.id}`} aria-label={`查看题目 ${question.id}`}>
                <QuestionView value={question.stem} assets={questionAssets} />
              </Link>
              <footer className="flow-actions question-card-actions">
                <LaterAction stage="S5">加入选题篮</LaterAction>
                <Link className="btn" to={`/questions/${question.id}`}>详情</Link>
                <Link className="btn" to={`/questions/${question.id}/edit`}>编辑</Link>
                <button className="btn btn-ghost btn-danger-text" type="button" onClick={() => setDeleteId(question.id)}>删除</button>
              </footer>
            </li>
          ))}
        </ul>
        {error && <p className="question-error" role="alert">题库加载失败。{error}</p>}
        {loading && <p className="flow-muted" role="status">正在加载题目…</p>}
        {!loading && nextOffset !== null && <button className="btn question-load-more" type="button" onClick={loadMore}>
          {error ? '重试' : '加载更多'}
        </button>}
      </div>
      {deleteId !== null && <DeleteQuestionDialog id={deleteId} onClose={() => setDeleteId(null)} onDeleted={() => {
        setItems((current) => current.filter((item) => item.id !== deleteId))
        setNextOffset((offset) => offset === null ? null : Math.max(0, offset - 1))
      }} />}
    </main>
  )
}
