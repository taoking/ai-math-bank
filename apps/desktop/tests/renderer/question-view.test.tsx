import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { QuestionView } from '../../src/renderer/src/question/QuestionView'
import { sampleQuestion } from '../../src/renderer/src/question/sample'
import type { QuestionContent } from '../../src/renderer/src/question/content'

const FIG = 'c'.repeat(64)
const assets = { url: (id: string) => `mathbank-asset://${id}` }

function render(value: QuestionContent, withAssets = true): string {
  return renderToStaticMarkup(<QuestionView value={value} assets={withAssets ? assets : undefined} />)
}

describe('QuestionView (read-only rendering)', () => {
  const html = render(sampleQuestion(FIG))

  it('renders formulas with KaTeX', () => {
    expect(html).toContain('class="q-math"')
    expect(html).toContain('class="katex"')
    expect(html).toContain('class="q-display"')
    expect(html).toContain('katex-display')
    // \frac renders as a KaTeX fraction (the source only stays in the MathML annotation).
    expect(html).toContain('class="mfrac"')
  })

  it('renders figure with its width, blanks in em, marks as tags', () => {
    expect(html).toContain(`src="mathbank-asset://${FIG}"`)
    expect(html).toContain('style="width:260px"')
    expect(html).toContain('class="blank" style="width:6em"')
    expect(html).toContain('<b>下列各数中</b>')
    expect(html).toContain('<u>相等</u>')
    expect(html).toContain('<sup>2</sup>')
    expect(html).toContain('<sub>0</sub>')
    expect(html).toContain('<br/>')
  })

  it('renders table, choices (letters by CSS counter), sub-questions and unrecognized blocks', () => {
    expect(html.match(/<tr>/g)).toHaveLength(2)
    expect(html.match(/<td>/g)).toHaveLength(8)
    expect(html).toContain('class="q-choices" data-cols="4"')
    expect(html.match(/class="q-opt"/g)).toHaveLength(4)
    expect(html.match(/class="q-sub"/g)).toHaveLength(2)
    expect(html).toContain('未识别内容')
    expect(html).toContain('原卷此处有手写批注，未能识别')
    // Letters and numbers are not in the stored content or the markup.
    expect(html).not.toMatch(/>A\.</)
    expect(html).not.toContain('(1)')
  })

  it('marks formulas KaTeX cannot render, and shows missing images', () => {
    const bad: QuestionContent = {
      schema: 1,
      doc: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'mathInline', attrs: { latex: '\\frac{1}{' } }] },
          { type: 'image', attrs: { assetId: FIG, width: null } }
        ]
      }
    }
    const out = render(bad, false)
    expect(out).toContain('class="q-math tex-error"')
    expect(out).toContain('\\frac{1}{')
    expect(out).toContain('class="q-img is-missing"')
  })
})
