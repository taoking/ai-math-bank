import { useCallback, useEffect, useRef, useState } from 'react'
import { validateQuestionContent, type Question } from '../../../../shared/question'
import { errorMessage, isRevisionConflict, questionDraft, questionPatch, type QuestionDraft } from './questionForm'

const SAVE_DELAY_MS = 1000

type SaveStatus =
  | { kind: 'saved'; updatedAt: string }
  | { kind: 'saving' }
  | { kind: 'failed' | 'invalid' | 'conflict' | 'load-error'; message: string }

export function useQuestionAutosave(initial: Question) {
  const [editSession] = useState(() => crypto.randomUUID())
  const [draft, setDraft] = useState(() => questionDraft(initial))
  const [status, setStatus] = useState<SaveStatus>({ kind: 'saved', updatedAt: initial.updatedAt })
  const saved = useRef(initial)
  const latest = useRef(draft)
  const cleanDraft = useRef(draft)
  const paused = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const saving = useRef<Promise<boolean> | null>(null)

  const hasPending = useCallback(() => latest.current !== cleanDraft.current || saving.current !== null, [])

  const save = useCallback(async (drain: boolean): Promise<boolean> => {
    while (hasPending()) {
      if (paused.current) return false
      if (!drain && timer.current !== undefined) return true
      if (saving.current) {
        if (!(await saving.current)) return false
        continue
      }
      const snapshot = latest.current
      let patch
      try {
        patch = questionPatch(saved.current, snapshot)
        if (Object.keys(patch).length === 0) {
          cleanDraft.current = snapshot
          setStatus({ kind: 'saved', updatedAt: saved.current.updatedAt })
          return true
        }
        const validation = validateQuestionContent(snapshot.stem)
        if (!validation.ok) throw new Error(`题干格式错误（${validation.error.path}） ${validation.error.message}`)
      } catch (error) {
        setStatus({ kind: 'invalid', message: errorMessage(error) })
        return false
      }

      setStatus({ kind: 'saving' })
      const update = window.mathBank.invoke('questions:update', initial.id, {
        patch,
        editSession,
        expectedRevision: saved.current.revision
      }).then((question) => {
        saved.current = question
        cleanDraft.current = snapshot
        if (!paused.current && latest.current === snapshot) {
          setStatus({ kind: 'saved', updatedAt: question.updatedAt })
        }
        return true
      }).catch((error: unknown) => {
        if (!paused.current) {
          if (isRevisionConflict(error)) {
            paused.current = true
            setStatus({ kind: 'conflict', message: '这道题已有更新。重新载入可查看最新版本。' })
          } else {
            setStatus({ kind: 'failed', message: errorMessage(error) })
          }
        }
        return false
      }).finally(() => {
        saving.current = null
      })
      saving.current = update
      if (!(await update)) return false
      if (!drain) return true
    }
    return true
  }, [editSession, hasPending, initial.id])

  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    return save(true)
  }, [save])

  const change = useCallback((changes: Partial<QuestionDraft>) => {
    const next = { ...latest.current, ...changes }
    latest.current = next
    setDraft(next)
    if (paused.current) return
    setStatus({ kind: 'saving' })
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      void save(false)
    }, SAVE_DELAY_MS)
  }, [save])

  const stopForContentError = useCallback((message: string) => {
    paused.current = true
    window.clearTimeout(timer.current)
    setStatus({ kind: 'load-error', message })
  }, [])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const discard = useCallback((): void => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    latest.current = cleanDraft.current
  }, [])

  return { draft, status, change, flush, hasPending, stopForContentError, discard }
}
