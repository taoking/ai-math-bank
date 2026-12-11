/**
 * Choice-group column layout (design §6.5, prototype Shell.layoutOptions):
 * if the widest choice fits a quarter of the row, use 4 columns; else if it
 * fits half, 2 columns; else 1. Export (S5) uses the same rule.
 */

export type ChoiceColumns = 1 | 2 | 4

/** Column gap in px; must match `.q-opts { column-gap }` in question.css. */
export const CHOICE_GAP = 16

export function chooseColumns(widest: number, available: number, gap = CHOICE_GAP): ChoiceColumns {
  if (widest <= (available - gap * 3) / 4) return 4
  if (widest <= (available - gap) / 2) return 2
  return 1
}

/**
 * Measure the natural (unwrapped) width of every `.q-opt` in `list` and set
 * `data-cols` on `host`. Choices are cloned into an off-screen box outside the
 * editor DOM, so ProseMirror never sees the measuring. Returns the column
 * count, or null when the list is not laid out yet (hidden, width 0).
 */
export function layoutChoices(host: HTMLElement, list: HTMLElement): ChoiceColumns | null {
  const style = getComputedStyle(list)
  const available = list.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0')
  if (!(available > 0)) return null

  const probe = document.createElement('div')
  probe.className = 'q-body q-opts-probe'
  probe.setAttribute('aria-hidden', 'true')
  // Same font size as the list, so em-based widths (blanks, images) match.
  probe.style.fontSize = style.fontSize
  for (const opt of list.querySelectorAll<HTMLElement>(':scope > .q-opt')) {
    probe.appendChild(opt.cloneNode(true))
  }
  document.body.appendChild(probe)
  let widest = 0
  for (const opt of probe.children) widest = Math.max(widest, opt.getBoundingClientRect().width)
  probe.remove()

  const cols = chooseColumns(widest, available)
  if (host.dataset.cols !== String(cols)) host.dataset.cols = String(cols)
  return cols
}
