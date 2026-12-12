import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MathfieldElement } from 'mathlive'
import { normalizeLatex } from '../../../shared/question'
import { renderTex } from './tex'

/**
 * Formula popover (P3, prototype QEditor.openFormula): MathLive visual editing
 * or LaTeX source, live KaTeX preview, and a small key pad. The LaTeX string is
 * the single source of truth; MathLive is loaded on first use.
 */
export interface FormulaPopoverProps {
  /** Screen rectangle to place the popover next to. */
  anchor: { left: number; top: number; bottom: number }
  initial: string
  isNew: boolean
  onSave: (latex: string) => void
  onDelete?: () => void
  onCancel: () => void
}

type Mode = 'visual' | 'latex'

/** Key pad: [inserted LaTeX with □ slots, face]. Same keys as the prototype. */
const KEYS: Record<string, [string, string][]> = {
  常用: [
    ['\\frac{□}{□}', '\\frac{a}{b}'],
    ['□^{□}', 'x^{n}'],
    ['□_{□}', 'x_{1}'],
    ['\\sqrt{□}', '\\sqrt{x}'],
    ['\\left|□\\right|', '|x|'],
    ['\\left(□\\right)', '(\\,)'],
    ['\\left[□\\right]', '[\\,]'],
    ['\\dfrac{□}{□}', '\\dfrac{a}{b}'],
    ['\\sqrt[□]{□}', '\\sqrt[3]{x}'],
    ['\\overline{□}', '\\overline{ab}']
  ],
  运算: [
    ['+', '+'],
    ['-', '-'],
    ['\\times', '\\times'],
    ['\\div', '\\div'],
    ['\\pm', '\\pm'],
    ['\\cdot', '\\cdot'],
    ['=', '='],
    ['\\approx', '\\approx'],
    ['\\%', '\\%'],
    ['^{\\circ}', '{}^{\\circ}']
  ],
  关系: [
    ['<', '<'],
    ['>', '>'],
    ['\\le', '\\le'],
    ['\\ge', '\\ge'],
    ['\\ne', '\\ne'],
    ['\\parallel', '\\parallel'],
    ['\\perp', '\\perp'],
    ['\\angle', '\\angle'],
    ['\\triangle', '\\triangle'],
    ['\\cong', '\\cong']
  ],
  字母: [
    ['\\pi', '\\pi'],
    ['\\alpha', '\\alpha'],
    ['\\beta', '\\beta'],
    ['\\theta', '\\theta'],
    ['\\Delta', '\\Delta'],
    ['x', 'x'],
    ['y', 'y'],
    ['a', 'a'],
    ['b', 'b'],
    ['n', 'n']
  ]
}
const TABS = Object.keys(KEYS)

let mathliveReady: Promise<typeof import('mathlive')> | null = null

/** Load MathLive once. Fonts come from the bundled KaTeX CSS; sounds and the built-in keyboard are off. */
function loadMathLive(): Promise<typeof import('mathlive')> {
  mathliveReady ??= import('mathlive').then((mod) => {
    mod.MathfieldElement.fontsDirectory = null
    mod.MathfieldElement.soundsDirectory = null
    mod.MathfieldElement.keypressSound = null
    mod.MathfieldElement.plonkSound = null
    return mod
  })
  return mathliveReady
}

function KeyFace({ tex }: { tex: string }): React.JSX.Element {
  const html = useMemo(() => {
    const r = renderTex(tex, false)
    return r.ok ? r.html : null
  }, [tex])
  return html ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <span>{tex}</span>
}

export function FormulaPopover({ anchor, initial, isNew, onSave, onDelete, onCancel }: FormulaPopoverProps): React.JSX.Element {
  const [mode, setMode] = useState<Mode>('visual')
  const [tex, setTex] = useState(initial)
  const [tab, setTab] = useState(TABS[0]!)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [hint, setHint] = useState('')
  const popRef = useRef<HTMLDivElement>(null)
  const fieldHost = useRef<HTMLDivElement>(null)
  const mfRef = useRef<MathfieldElement | null>(null)
  const srcRef = useRef<HTMLTextAreaElement>(null)
  // Set by any user edit. An untouched formula is saved as it was, so MathLive never rewrites
  // imported LaTeX (e.g. \dfrac{1}{2} -> \dfrac12) just because the popover was opened.
  const edited = useRef(false)
  const texRef = useRef(tex)
  useEffect(() => {
    texRef.current = tex
  }, [tex])

  // Preview the saved spelling, but keep the original source editable.
  const normalized = useMemo(
    () => !isNew && tex === initial ? { latex: tex, warnings: [] } : normalizeLatex(tex),
    [tex, initial, isNew]
  )
  const check = useMemo(() => (normalized.latex.trim() ? renderTex(normalized.latex, true) : null), [normalized])

  // Mount one MathLive field for the popover's lifetime.
  useEffect(() => {
    let cancelled = false
    let mf: MathfieldElement | null = null
    loadMathLive()
      .then(({ MathfieldElement }) => {
        if (cancelled || !fieldHost.current) return
        mf = new MathfieldElement()
        // Mount first: some MathLive setters (menuItems) throw on a detached field.
        fieldHost.current.replaceChildren(mf)
        mf.mathVirtualKeyboardPolicy = 'manual'
        mf.popoverPolicy = 'off'
        mf.menuItems = []
        mf.value = texRef.current
        mf.addEventListener('input', () => {
          if (!mf) return
          edited.current = true
          setTex(mf.getValue('latex-without-placeholders'))
        })
        mf.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
            e.preventDefault()
            popRef.current?.querySelector<HTMLButtonElement>('[data-ok]')?.click()
          }
        })
        mfRef.current = mf
        mf.focus()
      })
      .catch((err: unknown) => {
        if (cancelled) return
        console.warn('MathLive failed to start; falling back to LaTeX source', err)
        setLoadError('可视化编辑器无法启动，请直接输入 LaTeX 源码')
        setMode('latex')
      })
    return () => {
      cancelled = true
      mf?.remove()
      mfRef.current = null
    }
  }, [])

  const switchMode = useCallback((next: Mode) => {
    setMode(next)
    setHint('')
    if (next === 'visual' && mfRef.current) {
      mfRef.current.value = texRef.current
      requestAnimationFrame(() => mfRef.current?.focus())
    } else if (next === 'latex') {
      requestAnimationFrame(() => srcRef.current?.focus())
    }
  }, [])

  const insertKey = (snippet: string): void => {
    if (mode === 'visual' && mfRef.current) {
      mfRef.current.insert(snippet.replace(/□/g, '#?'), { selectionMode: 'placeholder', focus: true })
      edited.current = true
      setTex(mfRef.current.getValue('latex-without-placeholders'))
      return
    }
    const src = srcRef.current
    if (!src) return
    const text = snippet.replace(/□/g, '')
    const first = snippet.indexOf('□')
    const start = src.selectionStart
    const next = src.value.slice(0, start) + text + src.value.slice(src.selectionEnd)
    const caret = start + (first >= 0 ? first : text.length)
    edited.current = true
    setTex(next)
    requestAnimationFrame(() => {
      src.focus()
      src.setSelectionRange(caret, caret)
    })
  }

  const save = (): void => {
    if ((!edited.current || (mode === 'latex' && tex === initial)) && initial.trim()) {
      onSave(initial)
      return
    }
    // Read the field itself in visual mode: its last input may not have re-rendered yet.
    const mf = mode === 'visual' ? mfRef.current : null
    const raw = mf ? mf.getValue('latex-without-placeholders') : tex
    const value = normalizeLatex(raw).latex.trim()
    if (!value) {
      setHint('公式为空。不需要的话点“取消”' + (isNew ? '。' : '或“删除公式”。'))
      return
    }
    if (!renderTex(value, true).ok) {
      setTex(raw)
      setHint('公式有误，修正后再确定。')
      return
    }
    onSave(value)
  }

  // Place below the anchor, or above when there is no room; keep inside the window.
  useLayoutEffect(() => {
    const pop = popRef.current
    if (!pop) return
    const { offsetWidth: w, offsetHeight: h } = pop
    const left = Math.min(Math.max(12, anchor.left), window.innerWidth - w - 12)
    let top = anchor.bottom + 8
    if (top + h > window.innerHeight - 12) top = Math.max(12, anchor.top - h - 8)
    pop.style.left = `${left}px`
    pop.style.top = `${top}px`
  }, [anchor, mode, loadError])

  // Click outside = cancel.
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) onCancel()
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [onCancel])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      save()
    }
  }

  const error = check && !check.ok ? `公式有误：${check.error}` : ''
  const message = hint || error || loadError || normalized.warnings[0]

  return (
    <div
      ref={popRef}
      className={'fx-pop' + (error ? ' has-error' : '')}
      data-mode={mode}
      role="dialog"
      aria-label={isNew ? '插入公式' : '编辑公式'}
      onKeyDown={onKeyDown}
    >
      <div className="fx-head">
        <div className="segmented" role="group" aria-label="编辑方式">
          <button type="button" aria-pressed={mode === 'visual'} disabled={!!loadError} onClick={() => switchMode('visual')}>
            可视化
          </button>
          <button type="button" aria-pressed={mode === 'latex'} onClick={() => switchMode('latex')}>
            LaTeX 源码
          </button>
        </div>
        <span className="fx-title">{isNew ? '插入公式' : '编辑公式'}</span>
        <button type="button" className="icon-btn sm" aria-label="关闭" onClick={onCancel}>
          <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5 5l10 10M15 5 5 15" />
          </svg>
        </button>
      </div>

      <div className="fx-field" hidden={mode !== 'visual'}>
        <div ref={fieldHost} className="fx-mathfield">
          {!loadError && <span className="fx-empty">正在加载公式编辑器…</span>}
        </div>
      </div>
      <div className="fx-field fx-preview-box" hidden={mode !== 'latex'} aria-label="公式预览">
        {check?.ok ? (
          <div className="fx-preview" dangerouslySetInnerHTML={{ __html: check.html }} />
        ) : check ? (
          <code className="tex-error">{tex}</code>
        ) : (
          <span className="fx-empty">在下方输入 LaTeX，这里显示效果</span>
        )}
      </div>

      {mode === 'visual' && (
        <button type="button" className="fx-srcline" title="切换到 LaTeX 源码" onClick={() => switchMode('latex')}>
          <code>{normalized.latex || '（空）'}</code>
        </button>
      )}
      {mode === 'latex' && (
        <textarea
          ref={srcRef}
          className="fx-src input"
          rows={3}
          spellCheck={false}
          aria-label="LaTeX 源码"
          value={tex}
          onChange={(e) => {
            edited.current = true
            setTex(e.target.value)
            setHint('')
          }}
          autoFocus
        />
      )}
      <p className="fx-msg" role="status">
        {message}
      </p>

      {mode === 'visual' && (
        <div className="fx-kb">
          <div className="fx-kb-tabs" role="tablist">
            {TABS.map((name) => (
              <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
                {name}
              </button>
            ))}
            <span className="fx-kb-note">也可以直接打字，如 1/2、sqrt</span>
          </div>
          <div className="fx-keys">
            {KEYS[tab]!.map(([ins, face]) => (
              <button
                key={ins}
                type="button"
                className="fx-key"
                title={ins.replace(/□/g, '')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertKey(ins)}
              >
                <KeyFace tex={face} />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="fx-foot">
        {!isNew && onDelete && (
          <button type="button" className="btn btn-ghost btn-danger-text" onClick={onDelete}>
            删除公式
          </button>
        )}
        <span className="fx-spacer" />
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          取消
        </button>
        <button type="button" className="btn btn-primary" data-ok onClick={save}>
          确定
        </button>
      </div>
    </div>
  )
}
