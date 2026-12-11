import { useEffect, useId, useState } from 'react'
import { QUESTION_GRADES, QUESTION_TYPES, type Question } from '../../../../shared/question'
import { DIFFICULTY_LABELS, fullTime, GRADE_LABELS, TYPE_LABELS, type QuestionDraft } from './questionForm'

export function LaterAction({ children, stage }: { children: React.ReactNode; stage: 'S3' | 'S4' | 'S5' }): React.JSX.Element {
  return <button type="button" className="btn question-later-action" disabled>{children} · {stage}</button>
}

export function AnswerPlaceholder(): React.JSX.Element {
  return <section className="later"><h2 className="later-title">答案与解析 <span className="pill">后期功能</span></h2></section>
}

function TagsInput({ tags, onChange }: { tags: string[]; onChange: (tags: string[]) => void }): React.JSX.Element {
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [warning, setWarning] = useState('')
  const listId = useId()

  useEffect(() => {
    let active = true
    void window.mathBank.invoke('questions:listTags').then((names) => {
      if (active) setSuggestions(names)
    }).catch(() => {
      if (active) setWarning('暂时无法加载已有标签，可继续输入新标签。')
    })
    return () => { active = false }
  }, [])

  const label = input.trim()
  const add = (): void => {
    if (!label || tags.length >= 50) return
    if (!tags.includes(label)) onChange([...tags, label])
    setInput('')
  }

  return (
    <fieldset className="flow-fieldset question-tags">
      <legend>标签</legend>
      {tags.length > 0 && (
        <ul className="question-chips" aria-label="已添加标签">
          {tags.map((tag) => <li className="meta-chip" key={tag}>{tag}<button type="button" aria-label={`移除标签 ${tag}`} onClick={() => onChange(tags.filter((value) => value !== tag))}>×</button></li>)}
        </ul>
      )}
      <div className="question-tag-input">
        <input className="input" aria-label="添加标签" placeholder="输入或选择标签" list={listId} value={input} maxLength={100}
          disabled={tags.length >= 50} onChange={(event) => setInput(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            add()
          }}
        />
        <datalist id={listId}>{suggestions.filter((tag) => !tags.includes(tag)).map((tag) => <option value={tag} key={tag} />)}</datalist>
        <button className="btn" type="button" disabled={!label || tags.length >= 50} onClick={add}>添加</button>
      </div>
      {tags.length >= 50 && <p className="flow-muted">每题最多 50 个标签。</p>}
      {warning && <p className="flow-muted" role="status">{warning}</p>}
    </fieldset>
  )
}

export function EditableProperties({ draft, onChange, disabled }: {
  draft: QuestionDraft
  onChange: (changes: Partial<QuestionDraft>) => void
  disabled: boolean
}): React.JSX.Element {
  return (
    <aside className="flow-panel question-properties" aria-label="题目属性">
      <header className="flow-head"><h2>属性</h2></header>
      <fieldset className="flow-fieldset question-fields" disabled={disabled}>
        <fieldset className="flow-fieldset">
          <legend>年级</legend>
          <div className="question-grades">
            {QUESTION_GRADES.map((grade) => (
              <label className="choice" key={grade}>
                <input type="checkbox" checked={draft.grades.includes(grade)} onChange={(event) => onChange({
                  grades: event.currentTarget.checked ? [...draft.grades, grade] : draft.grades.filter((value) => value !== grade)
                })} />
                {GRADE_LABELS[grade]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flow-grid">
          <label className="flow-field">题型
            <select className="select" value={draft.type} onChange={(event) => {
              const type = QUESTION_TYPES.find((value) => value === event.currentTarget.value)
              if (type) onChange({ type })
            }}>
              {QUESTION_TYPES.map((type) => <option value={type} key={type}>{TYPE_LABELS[type]}</option>)}
            </select>
          </label>
          <label className="flow-field">难度
            <select className="select" value={draft.difficulty ?? ''} onChange={(event) => onChange({
              difficulty: event.currentTarget.value ? Number(event.currentTarget.value) : null
            })}>
              <option value="">未设置</option>
              {DIFFICULTY_LABELS.map((label, i) => <option value={i + 1} key={label}>{label}</option>)}
            </select>
          </label>
        </div>
        <TagsInput tags={draft.tags} onChange={(tags) => onChange({ tags })} />
        <label className="flow-field">默认分值
          <input className="input" type="number" min={0} max={100} step={0.5} value={draft.score}
            onChange={(event) => onChange({ score: event.currentTarget.value })} placeholder="未设置" />
        </label>
        <label className="flow-field">来源标记
          <input className="input" maxLength={500} value={draft.sourceLabel}
            onChange={(event) => onChange({ sourceLabel: event.currentTarget.value })} />
        </label>
        <label className="flow-field">教师备注
          <textarea className="input question-note" rows={2} maxLength={20000} value={draft.note}
            onChange={(event) => onChange({ note: event.currentTarget.value })} />
        </label>
        <div className="flow-actions">
          <LaterAction stage="S4">章节</LaterAction>
          <LaterAction stage="S3">打开原文</LaterAction>
        </div>
      </fieldset>
    </aside>
  )
}

export function ReadonlyProperties({ question }: { question: Question }): React.JSX.Element {
  return (
    <aside className="flow-panel question-properties" aria-label="题目属性">
      <header className="flow-head"><h2>属性</h2></header>
      <div className="flow-pad">
        <dl className="props">
          <dt>年级</dt><dd>{question.grades.map((grade) => GRADE_LABELS[grade]).join('、') || '—'}</dd>
          <dt>题型</dt><dd>{TYPE_LABELS[question.type]}</dd>
          <dt>难度</dt><dd>{question.difficulty === null ? '—' : DIFFICULTY_LABELS[question.difficulty - 1]}</dd>
          <dt>标签</dt><dd>{question.tags.length ? question.tags.map((tag) => <span className="meta-chip" key={tag}>{tag}</span>) : '—'}</dd>
          <dt>默认分值</dt><dd>{question.defaultScore ?? '—'}</dd>
          <dt>来源标记</dt><dd>{question.sourceLabel || '—'}</dd>
          {question.sourceFileId !== null && <><dt>来源文件</dt><dd>{question.sourceFileId}</dd></>}
          {question.sourcePage !== null && <><dt>来源页码</dt><dd>{question.sourcePage}</dd></>}
          <dt>教师备注</dt><dd className="question-note-read">{question.note || '—'}</dd>
          <dt>入库时间</dt><dd><time dateTime={question.createdAt}>{fullTime.format(new Date(question.createdAt))}</time></dd>
          <dt>章节</dt><dd><LaterAction stage="S4">设置章节</LaterAction></dd>
          <dt>来源</dt><dd><LaterAction stage="S3">打开原文</LaterAction></dd>
          <dt>组卷记录</dt><dd><LaterAction stage="S5">查看记录</LaterAction></dd>
        </dl>
      </div>
    </aside>
  )
}
