import { Fragment, useLayoutEffect, useRef } from 'react'
import 'katex/dist/katex.min.css'
import './question.css'
import type { AssetUrlPort } from './assets'
import { layoutChoices } from './choiceLayout'
import type { BlockNode, ChoiceNode, InlineNode, ParagraphNode, QuestionContent, TableNode, TextMark } from '../../../shared/question'
import { BLANK_LENGTH } from './content'
import { renderTex, type TexResult } from './tex'

export interface QuestionViewProps {
  value: QuestionContent
  /** Image URLs. Without it images show as "图片缺失". */
  assets?: AssetUrlPort
  className?: string
}

// KaTeX output cache: lists render the same formulas over and over.
const texCache = new Map<string, TexResult>()
function cachedTex(latex: string, display: boolean): TexResult {
  const key = (display ? 'D' : 'I') + latex
  let hit = texCache.get(key)
  if (!hit) {
    if (texCache.size > 2000) texCache.clear()
    hit = renderTex(latex, display)
    texCache.set(key, hit)
  }
  return hit
}

function Tex({ latex, display }: { latex: string; display: boolean }): React.JSX.Element {
  const Tag = display ? 'div' : 'span'
  const cls = display ? 'q-display' : 'q-math'
  if (!latex.trim()) return <Tag className={`${cls} tex-empty`}>公式</Tag>
  const r = cachedTex(latex, display)
  if (!r.ok) {
    return (
      <Tag className={`${cls} tex-error`} title={`公式无法显示：${r.error}`}>
        {latex}
      </Tag>
    )
  }
  return <Tag className={cls} dangerouslySetInnerHTML={{ __html: r.html }} />
}

const MARK_TAGS: Record<TextMark['type'], 'b' | 'i' | 'u' | 'sup' | 'sub'> = {
  bold: 'b',
  italic: 'i',
  underline: 'u',
  superscript: 'sup',
  subscript: 'sub'
}

function Inline({ node }: { node: InlineNode }): React.JSX.Element | null {
  switch (node.type) {
    case 'text': {
      let out: React.ReactNode = node.text
      for (const mark of [...(node.marks ?? [])].reverse()) {
        const Tag = MARK_TAGS[mark.type]
        out = <Tag>{out}</Tag>
      }
      return <>{out}</>
    }
    case 'mathInline':
      return <Tex latex={node.attrs.latex} display={false} />
    case 'blank':
      return <span className="blank" style={{ width: `${node.attrs?.length ?? BLANK_LENGTH.default}em` }} aria-label="填空" />
    case 'hardBreak':
      return <br />
    default:
      return null
  }
}

function Paragraph({ node }: { node: ParagraphNode }): React.JSX.Element {
  return (
    <p className="q-p">
      {node.content?.length ? node.content.map((c, i) => <Inline key={i} node={c} />) : <br />}
    </p>
  )
}

function Img({ assetId, width, assets }: { assetId: string; width: number | null; assets?: AssetUrlPort }): React.JSX.Element {
  const src = assets?.url(assetId) ?? ''
  return (
    <figure className={'q-img' + (src ? '' : ' is-missing')}>
      {src && <img src={src} alt="题目配图" style={width == null ? undefined : { width }} />}
    </figure>
  )
}

function Table({ node }: { node: TableNode }): React.JSX.Element {
  return (
    <table className="q-table">
      <tbody>
        {node.content.map((row, r) => (
          <tr key={r}>
            {row.content.map((cell, c) => (
              <td key={c} style={cell.attrs.colwidth?.[0] ? { width: cell.attrs.colwidth[0] } : undefined}>
                {cell.content.map((p, i) => (
                  <Paragraph key={i} node={p} />
                ))}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Choices({ choices, assets }: { choices: ChoiceNode[]; assets?: AssetUrlPort }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const h = host.current
    const l = list.current
    if (!h || !l) return
    const layout = (): void => void layoutChoices(h, l)
    layout()
    // Web fonts (KaTeX) change widths once loaded; resizing changes the room.
    let alive = true
    void document.fonts?.ready.then(() => alive && layout())
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(layout)
    ro?.observe(h)
    return () => {
      alive = false
      ro?.disconnect()
    }
  }, [choices])
  return (
    <div className="q-choices" data-cols="4" ref={host}>
      <div className="q-opts" ref={list}>
        {choices.map((choice, i) => (
          <div className="q-opt" key={i}>
            <div className="q-opt-body">
              {choice.content.map((b, j) => (
                <Block key={j} node={b} assets={assets} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Block({ node, assets }: { node: BlockNode; assets?: AssetUrlPort }): React.JSX.Element | null {
  switch (node.type) {
    case 'paragraph':
      return <Paragraph node={node} />
    case 'mathBlock':
      return <Tex latex={node.attrs.latex} display />
    case 'image':
      return <Img assetId={node.attrs.assetId} width={node.attrs.width} assets={assets} />
    case 'table':
      return <Table node={node} />
    case 'choices':
      return <Choices choices={node.content} assets={assets} />
    case 'subQuestions':
      return (
        <div className="q-subs">
          {node.content.map((sub, i) => (
            <div className="q-sub" key={i}>
              <div className="q-sub-body">
                {sub.content.map((b, j) => (
                  <Block key={j} node={b} assets={assets} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )
    case 'unrecognized':
      return (
        <div className="q-unrec">
          <div className="q-unrec-head">未识别内容</div>
          {node.attrs.assetId && assets && <img src={assets.url(node.attrs.assetId)} alt="未识别内容的原图" />}
          {node.attrs.note && <p className="q-unrec-note">{node.attrs.note}</p>}
        </div>
      )
    default:
      return null
  }
}

/**
 * Read-only rendering of format-v1 content in the exam-paper style (detail
 * page now; question list and review desk later). Pure function of the JSON:
 * no editor instance, formulas through KaTeX (cached), choice columns 4/2/1.
 */
export function QuestionView({ value, assets, className }: QuestionViewProps): React.JSX.Element {
  return (
    <div className={'q-body q-view' + (className ? ` ${className}` : '')}>
      {value.doc.content.map((node, i) => (
        <Fragment key={i}>
          <Block node={node} assets={assets} />
        </Fragment>
      ))}
    </div>
  )
}
