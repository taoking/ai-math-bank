import katex from 'katex'

export type TexResult = { ok: true; html: string } | { ok: false; error: string }

/** Render LaTeX with KaTeX. Never throws: parse errors come back as { ok: false }. */
export function renderTex(latex: string, display: boolean): TexResult {
  try {
    return {
      ok: true,
      html: katex.renderToString(latex, { displayMode: display, throwOnError: true, output: 'htmlAndMathml' })
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: message.replace(/^KaTeX parse error:\s*/, '') }
  }
}

/**
 * Fill `el` with the rendered formula. A formula KaTeX cannot render is shown
 * as its source, marked yellow (.tex-error, design §6.5); an empty one as a
 * dashed "公式" placeholder (.tex-empty).
 */
export function paintTex(el: HTMLElement, latex: string, display: boolean): void {
  el.classList.remove('tex-error', 'tex-empty')
  el.removeAttribute('title')
  if (!latex.trim()) {
    el.classList.add('tex-empty')
    el.textContent = '公式'
    return
  }
  const result = renderTex(latex, display)
  if (result.ok) {
    el.innerHTML = result.html
  } else {
    el.classList.add('tex-error')
    el.title = `公式无法显示：${result.error}`
    el.textContent = latex
  }
}
