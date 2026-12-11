import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import type { Question } from '../../../../shared/question'
import { QuestionDetail } from './QuestionDetail'
import { QuestionEdit } from './QuestionEdit'
import { errorMessage } from './questionForm'
import './questions.css'

export function QuestionPage({ editing = false }: { editing?: boolean }): React.JSX.Element {
  const { id } = useParams()
  const questionId = id && /^[1-9][0-9]*$/.test(id) ? Number(id) : NaN
  if (!Number.isSafeInteger(questionId)) return <QuestionLoadStatus message="找不到这道题。" />
  return <LoadedQuestionPage key={`${questionId}:${editing}`} id={questionId} editing={editing} />
}

function LoadedQuestionPage({ id, editing }: { id: number; editing: boolean }): React.JSX.Element {
  const [question, setQuestion] = useState<Question | null | undefined>(undefined)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [editorKey, setEditorKey] = useState(0)

  useEffect(() => {
    let active = true
    void window.mathBank.invoke('questions:get', id).then((loaded) => {
      if (!active) return
      setQuestion(loaded)
      setError('')
    }).catch((err: unknown) => {
      if (active) setError(errorMessage(err))
    })
    return () => { active = false }
  }, [id, attempt])

  const reloadEditor = async (): Promise<void> => {
    const loaded = await window.mathBank.invoke('questions:get', id)
    if (!loaded) throw new Error('找不到这道题，可能已被删除。')
    setQuestion(loaded)
    setEditorKey((value) => value + 1)
  }

  if (error) return <QuestionLoadStatus message={`题目加载失败。${error}`} error onRetry={() => setAttempt((value) => value + 1)} />
  if (question === null) return <QuestionLoadStatus message="找不到这道题，可能已被删除。" />
  if (!question) return <QuestionLoadStatus message="正在加载题目…" />
  return editing ? <QuestionEdit key={editorKey} initial={question} onReload={reloadEditor} /> : <QuestionDetail initial={question} />
}

function QuestionLoadStatus({ message, error, onRetry }: {
  message: string
  error?: boolean
  onRetry?: () => void
}): React.JSX.Element {
  return <main className="page question-page"><div className="flow-stack">
    <div><Link to="/bank" className="btn btn-ghost">← 返回题库</Link></div>
    <p className={error ? 'question-error' : 'flow-muted'} role={error ? 'alert' : 'status'}>{message}</p>
    {onRetry && <div><button className="btn" type="button" onClick={onRetry}>重试</button></div>}
  </div></main>
}
