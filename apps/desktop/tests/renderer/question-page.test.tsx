// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuestionUpdateInput } from '../../src/shared/ipc/questions'
import { EXAMPLE_QUESTION, type Question } from '../../src/shared/question'
import { QuestionEdit } from '../../src/renderer/src/pages/questions/QuestionEdit'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

Object.assign(HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) { this.open = true },
  close(this: HTMLDialogElement) { this.open = false }
})

const initial: Question = {
  ...EXAMPLE_QUESTION,
  id: 1, revision: 5, reviewStatus: 'accepted',
  sourceFileId: null, sourcePage: null,
  createdAt: '2026-12-12T09:00:00.000Z', updatedAt: '2026-12-12T10:00:00.000Z'
}
const update = vi.fn<(id: number, input: QuestionUpdateInput) => Promise<Question>>()
const onReload = vi.fn<() => Promise<void>>()
let root: Root
let host: HTMLDivElement
let router: ReturnType<typeof createMemoryRouter>

beforeEach(() => {
  vi.useFakeTimers()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  update.mockReset().mockImplementation(async (_id, { patch, expectedRevision }) => ({
    ...initial, ...patch, revision: expectedRevision + 1
  }))
  onReload.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('mathBank', {
    invoke: (channel: string, ...args: [number, QuestionUpdateInput]) => {
      if (channel === 'questions:update') return update(...args)
      if (channel === 'questions:listTags') return Promise.resolve(['几何'])
      throw new Error(channel)
    }
  })

})

afterEach(() => {
  act(() => root.unmount())
  router?.dispose()
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function render(question = initial): Promise<void> {
  router = createMemoryRouter([
    { path: '/questions/1/edit', element: <QuestionEdit initial={question} onReload={onReload} /> },
    { path: '/questions/1', element: <h1>详情</h1> }
  ], { initialEntries: ['/questions/1/edit'] })
  await act(async () => root.render(<RouterProvider router={router} />))
}

function populate(label: string, value: string): void {
  const field = [...host.querySelectorAll('label')].find((element) => element.textContent?.startsWith(label))
    ?.querySelector('input, select, textarea') ?? host.querySelector(`input[aria-label="${label}"]`)
  if (!field) throw new Error(`missing field ${label}`)
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set
  act(() => {
    setter?.call(field, value)
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
}

function click(text: string): void {
  const button = [...host.querySelectorAll('button, a')].find((item) => item.textContent?.trim() === text)
  if (!(button instanceof HTMLElement)) throw new Error(`missing button ${text}`)
  act(() => button.click())
}

function attemptWindowClose(): Event {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event
}

const advance = (milliseconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(milliseconds) })
const revisionConflict = new Error('Error invoking remote method: Error: QuestionRevisionConflictError: expected revision 5, current revision 6')

describe('question edit autosave', () => {
  it('debounces field changes and submits only edited properties with the latest revision', async () => {
    await render()
    await advance(1500)
    expect(update).not.toHaveBeenCalled()

    populate('来源标记', '随堂')
    await advance(750)
    populate('来源标记', '随堂练习')
    populate('难度', '3')
    populate('默认分值', '6.5')
    populate('添加标签', '几何')
    expect(host.querySelector('datalist option')?.getAttribute('value')).toBe('几何')
    click('添加')
    const grade = [...host.querySelectorAll('label')].find((item) => item.textContent?.trim() === '八上')?.querySelector('input')
    act(() => grade?.click())
    await advance(999)
    expect(update).not.toHaveBeenCalled()
    await advance(1)
    expect(update).toHaveBeenCalledExactlyOnceWith(1, {
      patch: { sourceLabel: '随堂练习', difficulty: 3, defaultScore: 6.5, tags: ['三角形', '面积', '几何'], grades: ['g7a', 'g7b', 'g8a'] },
      expectedRevision: 5, editSession: expect.any(String)
    })
    expect(host.querySelector('[role="status"]')?.textContent).toContain('已保存')

    const session = update.mock.calls[0]![1].editSession
    populate('题型', 'fill')
    populate('教师备注', '留作复习')
    await advance(1000)
    expect(update).toHaveBeenLastCalledWith(1, {
      patch: { type: 'fill', note: '留作复习' }, expectedRevision: 6, editSession: session
    })
  })

  it('skips a reverted patch and flushes immediately before leaving through a link', async () => {
    await render()
    populate('来源标记', '临时')
    populate('来源标记', initial.sourceLabel ?? '')
    await advance(1000)
    expect(update).not.toHaveBeenCalled()

    populate('来源标记', '立即保存')
    await act(async () => click('← 返回详情'))
    expect(update).toHaveBeenCalledExactlyOnceWith(1, expect.objectContaining({ patch: { sourceLabel: '立即保存' } }))
    expect(router.state.location.pathname).toBe('/questions/1')
  })

  it('waits for an in-flight save while respecting the debounce for newer edits', async () => {
    let finish: (question: Question) => void = () => undefined
    update.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await render()
    populate('来源标记', '第一次保存')
    await advance(1000)
    populate('来源标记', '仍在编辑')
    await advance(300)
    await act(async () => finish({ ...initial, sourceLabel: '第一次保存', revision: 6 }))
    expect(update).toHaveBeenCalledTimes(1)
    await advance(700)
    expect(update).toHaveBeenLastCalledWith(1, expect.objectContaining({
      patch: { sourceLabel: '仍在编辑' }, expectedRevision: 6
    }))
  })

  it('blocks an unsafe leave on revision conflict and offers an explicit reload', async () => {
    update.mockRejectedValue(revisionConflict)
    await render()
    populate('来源标记', '未保存的改动')
    await act(async () => click('← 返回详情'))
    expect(router.state.location.pathname).toBe('/questions/1/edit')
    expect(host.textContent).toContain('保存冲突')
    click('返回修改')
    populate('教师备注', '也不覆盖远端')
    await advance(3000)
    expect(update).toHaveBeenCalledTimes(1)
    click('重新载入')
    expect(onReload).not.toHaveBeenCalled()
    await act(async () => click('确认重新载入'))
    expect(onReload).toHaveBeenCalledOnce()
  })

  it('validates properties before sending a patch and can retry an IPC failure', async () => {
    await render()
    populate('默认分值', '4.25')
    await advance(1000)
    expect(host.textContent).toContain('0.5 为步长')
    expect(update).not.toHaveBeenCalled()

    update.mockRejectedValueOnce(new Error('暂时无法访问题库'))
    populate('默认分值', '4')
    await advance(1000)
    expect(host.textContent).toContain('保存失败（可重试）')
    await act(async () => click('重试保存'))
    expect(update).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('已保存')
  })

  it('disables editing and never updates a stem rejected on load', async () => {
    await render({ ...initial, stem: { schema: 1, doc: { type: 'doc', content: [] } } })
    expect(host.textContent).toContain('题干无法载入，自动保存已停用')
    expect(host.querySelector('fieldset[disabled]')).not.toBeNull()
    await act(async () => click('← 返回详情'))
    expect(router.state.location.pathname).toBe('/questions/1')
    expect(update).not.toHaveBeenCalled()
  })
})

describe.each([
  { error: new Error('暂时无法访问题库'), reason: '暂时无法访问题库', score: '4', writes: 2 },
  { error: null, reason: '0.5 为步长', score: '4.25', writes: 0 },
  { error: revisionConflict, reason: '这道题已有更新', score: '4', writes: 1 }
])('leaving when the save reports $reason', ({ error, reason, score, writes }) => {
  it.each(['route', 'window'] as const)('keeps the draft until the user confirms discard for %s', async (target) => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {
      expect(attemptWindowClose().defaultPrevented).toBe(false)
    })
    if (error) update.mockRejectedValue(error)
    await render()
    populate('默认分值', score)

    const attempt = () => {
      if (target === 'route') click('← 返回详情')
      else expect(attemptWindowClose().defaultPrevented).toBe(true)
    }
    const expectEditorOpen = () => {
      expect(router.state.location.pathname).toBe('/questions/1/edit')
      expect(close).not.toHaveBeenCalled()
    }

    await act(async () => attempt())
    expectEditorOpen()
    expect(host.querySelector('dialog[open]')?.textContent).toContain(reason)
    click('返回修改')
    expect(host.querySelector('dialog[open]')).toBeNull()
    expect(host.querySelector<HTMLInputElement>('input[type=number]')?.value).toBe(score)
    expectEditorOpen()

    await act(async () => attempt())
    await act(async () => click(target === 'route' ? '放弃改动并离开' : '放弃改动并关闭'))
    if (target === 'route') {
      expect(router.state.location.pathname).toBe('/questions/1')
      expect(close).not.toHaveBeenCalled()
    } else {
      expect(close).toHaveBeenCalledOnce()
      expect(host.querySelector('dialog[open]')).toBeNull()
    }
    expect(update).toHaveBeenCalledTimes(writes)
  })
})
