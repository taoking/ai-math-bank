import { CONTENT_SCHEMA_VERSION, type InlineNode, type ParagraphNode, type QuestionContent } from './content'

const t = (text: string, ...marks: ('bold' | 'italic' | 'underline' | 'superscript' | 'subscript')[]): InlineNode =>
  marks.length ? { type: 'text', text, marks: marks.map((type) => ({ type })) } : { type: 'text', text }
const m = (latex: string): InlineNode => ({ type: 'mathInline', attrs: { latex } })
const p = (...content: InlineNode[]): ParagraphNode => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' })
const cell = (...content: InlineNode[]) => ({
  type: 'tableCell' as const,
  attrs: { colspan: 1 as const, rowspan: 1 as const, colwidth: null },
  content: [p(...content)]
})

/**
 * Demo question for the dev editor page (#/dev/editor) and the renderer
 * tests: fraction, absolute value, figure, table, choice group, blank and two
 * sub-questions, plus one of every other node and mark. `figureId` is the
 * assetId of the number-line figure.
 */
export function sampleQuestion(figureId: string): QuestionContent {
  return {
    schema: CONTENT_SCHEMA_VERSION,
    doc: {
      type: 'doc',
      content: [
        p(
          t('如图，数轴上点 '),
          m('A'),
          t('、'),
          m('B'),
          t(' 表示的数分别为 '),
          m('a'),
          t('、'),
          m('b'),
          t('，且 '),
          m('\\left|a\\right|=2'),
          t('，'),
          m('b=\\frac{1}{2}'),
          t('。')
        ),
        { type: 'image', attrs: { assetId: figureId, width: 260 } },
        p(t('则 '), m('a+b'), t(' 的值为 '), { type: 'blank', attrs: { length: 6 } }, t('，'), t('下列各数中', 'bold'), t('与它'), t('相等', 'underline'), t('的是：')),
        {
          type: 'choices',
          content: [
            { type: 'choice', content: [p(m('-\\frac{3}{2}'))] },
            { type: 'choice', content: [p(m('\\frac{3}{2}'))] },
            { type: 'choice', content: [p(m('\\left|-\\frac{3}{2}\\right|'))] },
            { type: 'choice', content: [p(m('-\\left|\\frac{5}{2}\\right|'))] }
          ]
        },
        p(t('下表列出了 '), m('x'), t(' 取不同值时代数式的值（单位：cm'), t('2', 'superscript'), t('，'), t('x', 'italic'), t('0', 'subscript'), t(' 为初始值）：')),
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [cell(m('x')), cell(m('-2')), cell(m('0')), cell(m('\\frac{1}{2}'))] },
            { type: 'tableRow', content: [cell(m('\\left|x\\right|')), cell(t('2')), cell(t('0')), cell({ type: 'blank', attrs: { length: 3 } })] }
          ]
        },
        { type: 'mathBlock', attrs: { latex: '\\left|a-b\\right|=\\left|-2-\\frac{1}{2}\\right|=\\frac{5}{2}' } },
        {
          type: 'subQuestions',
          content: [
            { type: 'subQuestion', content: [p(t('化简：'), m('\\left|a-b\\right|+\\left|b\\right|'), t('；'))] },
            {
              type: 'subQuestion',
              content: [p(t('求 '), m('\\dfrac{a+b}{a-b}'), t(' 的值，'), { type: 'hardBreak' }, t('并说明理由。'))]
            }
          ]
        },
        { type: 'unrecognized', attrs: { assetId: null, note: '原卷此处有手写批注，未能识别' } }
      ]
    }
  }
}
