import { useEffect, useId, useRef, useState } from 'react'
import { errorMessage } from './questionForm'

export function QuestionDialog({ title, onClose, busy = false, children }: {
  title: string
  onClose: () => void
  busy?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  return (
    <dialog ref={dialog} className="question-dialog flow-panel" aria-labelledby={heading} onCancel={(event) => {
      event.preventDefault()
      if (!busy) onClose()
    }}>
      <header className="flow-head"><h2 id={heading}>{title}</h2></header>
      {children}
    </dialog>
  )
}

export function ConfirmQuestionAction({ title, description, action, danger, onClose, onConfirm }: {
  title: string
  description: string
  action: string
  danger?: boolean
  onClose: () => void
  onConfirm: () => Promise<void>
}): React.JSX.Element {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const confirm = async (): Promise<void> => {
    setPending(true)
    setError('')
    try {
      await onConfirm()
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setPending(false)
    }
  }
  return (
    <QuestionDialog title={title} onClose={onClose} busy={pending}>
      <div className="flow-pad flow-stack">
        <p>{description}</p>
        {error && <p className="question-error" role="alert">{error}</p>}
        <div className="flow-actions question-dialog-actions">
          <button className="btn" type="button" disabled={pending} onClick={onClose}>取消</button>
          <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} type="button" disabled={pending}
            onClick={() => void confirm()}>{pending ? '处理中…' : action}</button>
        </div>
      </div>
    </QuestionDialog>
  )
}

export function DeleteQuestionDialog({ id, onClose, onDeleted }: {
  id: number
  onClose: () => void
  onDeleted: () => void
}): React.JSX.Element {
  return <ConfirmQuestionAction title="删除题目？" description="删除后，这道题会从题库列表移除。" action="删除题目" danger
    onClose={onClose} onConfirm={async () => {
      await window.mathBank.invoke('questions:delete', id)
      onDeleted()
    }} />
}
