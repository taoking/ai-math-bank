import { useId } from 'react'
import type { ApiKeyState } from '../../../../shared/ipc/settings'
import { KEEP, keySummary, type KeyDraft } from './form'

export interface KeyFieldProps {
  label: string
  state: ApiKeyState
  draft: KeyDraft
  onChange: (draft: KeyDraft) => void
  /** Placeholder when no key is stored (e.g. "留空复用通用配置"). */
  emptyPlaceholder?: string
  /** False when the OS cannot encrypt keys. */
  storageAvailable: boolean
}

/**
 * API key input. A stored key is never sent to the page: it shows the mask
 * from the main process with "替换" / "清除". Typing goes into the draft only;
 * the page drops the draft after saving.
 */
export function KeyField({
  label,
  state,
  draft,
  onChange,
  emptyPlaceholder = '粘贴 API Key',
  storageAvailable
}: KeyFieldProps): React.JSX.Element {
  const id = useId()
  const stored = state.status !== 'unset'
  const editing = draft.mode === 'set' || (!stored && draft.mode !== 'clear')

  if (editing) {
    return (
      <div className="flow-field">
        <label htmlFor={id}>{label}</label>
        <div className="key-edit">
          <input
            id={id}
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            // Focus only after the user asked to replace a stored key.
            autoFocus={stored}
            disabled={!storageAvailable}
            placeholder={storageAvailable ? (stored ? '输入新的 Key' : emptyPlaceholder) : '系统无法加密，不能保存 Key'}
            value={draft.mode === 'set' ? draft.value : ''}
            onChange={(e) => onChange({ mode: 'set', value: e.target.value })}
          />
          {stored && (
            <button type="button" className="btn btn-ghost" onClick={() => onChange(KEEP)}>
              取消替换
            </button>
          )}
        </div>
      </div>
    )
  }

  const tone =
    draft.mode === 'clear' ? 'is-cleared' : state.status === 'unreadable' ? 'is-unreadable' : 'is-set'
  return (
    <div className="flow-field" role="group" aria-labelledby={id}>
      <span id={id}>{label}</span>
      <div className={`key-display ${tone}`}>
        <span className="key-mask" data-testid="key-mask">
          {keySummary(state, draft)}
        </span>
        {draft.mode === 'clear' ? (
          <button type="button" className="btn btn-ghost" onClick={() => onChange(KEEP)}>
            撤销
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!storageAvailable}
              onClick={() => onChange({ mode: 'set', value: '' })}
            >
              替换
            </button>
            <button type="button" className="btn btn-ghost btn-danger-text" onClick={() => onChange({ mode: 'clear' })}>
              清除
            </button>
          </>
        )}
      </div>
    </div>
  )
}
