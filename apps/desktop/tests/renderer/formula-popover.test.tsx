// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FormulaPopover } from '../../src/renderer/src/question/FormulaPopover'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// Reproduce the MathLive spellings observed in the real Electron smoke test.
vi.mock('mathlive', () => {
  class MathfieldElement extends HTMLElement {
    value = ''
    getValue(): string { return this.value }
  }
  customElements.define('test-math-field', MathfieldElement)
  return { MathfieldElement }
})

let host: HTMLDivElement
let root: Root
const save = vi.fn()
beforeEach(() => {
  save.mockClear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function open(initial: string): Promise<void> {
  await act(async () => root.render(
    <FormulaPopover anchor={{ left: 0, top: 0, bottom: 0 }} initial={initial} isNew={!initial} onSave={save} onCancel={() => undefined} />
  ))
}

function confirm(): void {
  act(() => host.querySelector<HTMLButtonElement>('[data-ok]')!.click())
}

function editSource(source: string): void {
  act(() => host.querySelectorAll('button')[1]!.click())
  const textarea = host.querySelector('textarea')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, source)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('formula normalization in the editor', () => {
  it.each(['', 'x'])('previews and saves edited LaTeX (initial %s)', async initial => {
    await open(initial)
    editSource('△ABC≌△DEF')
    expect(host.querySelector('textarea')?.value).toBe('△ABC≌△DEF')
    expect(host.querySelector('.fx-preview annotation')?.textContent).toBe('\\triangle ABC\\cong\\triangle DEF')
    confirm()
    expect(save).toHaveBeenCalledWith('\\triangle ABC\\cong\\triangle DEF')
  })

  it.each(['', 'x'])('normalizes the final visual editor value (initial %s)', async initial => {
    await open(initial)
    const field = host.querySelector<HTMLInputElement>('test-math-field')!
    act(() => {
      field.value = '\\dfrac12+30\\degree'
      field.dispatchEvent(new Event('input'))
    })
    expect(host.querySelector('.fx-srcline code')?.textContent).toBe('\\dfrac{1}{2}+30^{\\circ}')
    confirm()
    expect(save).toHaveBeenCalledWith('\\dfrac{1}{2}+30^{\\circ}')
  })

  it('preserves an unedited legacy formula when switching modes', async () => {
    await open('  \\dfrac12+30\\degree  ')
    act(() => host.querySelectorAll('button')[1]!.click())
    confirm()
    expect(save).toHaveBeenCalledWith('  \\dfrac12+30\\degree  ')
  })

  it('keeps unrenderable source in the field for correction', async () => {
    await open('')
    editSource('\\unknown{Δ}')
    confirm()
    expect(host.querySelector('textarea')?.value).toBe('\\unknown{Δ}')
    expect(host.querySelector('[role="status"]')?.textContent).toContain('公式有误')
    expect(save).not.toHaveBeenCalled()
  })
})
