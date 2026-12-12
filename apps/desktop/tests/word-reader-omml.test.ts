import { strFromU8, strToU8, unzipSync } from 'fflate'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { convertOmml, serializeOmml } from '../src/main/word/reader/omml'
import { ns, parseXml } from '../src/main/word/reader/xml'
import { normalizeLatex } from '../src/shared/question/normalizeLatex'

const execFile = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ execFile }))

const xml = (content: string): string => `<m:oMath xmlns:m="${ns.m}">${content}</m:oMath>`
const fraction = '<m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f>'

beforeEach(() => execFile.mockReset())

describe('OMML reader', () => {
  it('preserves explicit upright Latin math runs and rejects unknown constructs', () => {
    const expression = parseXml(strToU8(xml('<m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>cm</m:t></m:r>'))).documentElement!
    const serialized = serializeOmml(expression)
    expect(serialized).toContain('<m:nor/>')
    expect(expression.toString()).not.toContain('<m:nor/>')
    const unsupported = parseXml(strToU8(xml('<m:imaginaryNode/>'))).documentElement!
    expect(serializeOmml(unsupported)).toBeNull()
  })

  it('matches paragraphs by ID and preserves the trailing TeX control space through normalization', async () => {
    const cases = String.raw`\left\{ \begin{matrix}
x = 1 \\
y = 2
\end{matrix} \right.\ `
    const para = (id: string, latex: string) => ({
      t: 'Para', c: [{ t: 'Str', c: 'mathbank-' + id }, { t: 'Math', c: [{ t: 'InlineMath' }, latex] }]
    })
    execFile.mockImplementation((_exe, _args, _options, done: (error: unknown, stdout: string) => void) => ({
      stdin: {
        on: vi.fn(),
        end(bytes: Uint8Array) {
          const parts = unzipSync(bytes)
          expect(Object.keys(parts)).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/document.xml'])
          const doc = strFromU8(parts['word/document.xml']!)
          expect(doc).toContain('mathbank-f0001')
          expect(doc).toContain(fraction)
          done(null, JSON.stringify({ blocks: [para('f0003', cases), para('f0001', String.raw`\frac{1}{2}`)] }))
        }
      }
    }))
    const result = await convertOmml([
      { id: 'f0001', xml: xml(fraction) },
      { id: 'f0002', xml: xml('') },
      { id: 'f0003', xml: xml('<m:eqArr/>') }
    ], 'configured-pandoc')
    expect(result.get('f0001')).toEqual({ latex: String.raw`\frac{1}{2}`, failureReason: null })
    expect(result.get('f0002')).toEqual({ latex: null, failureReason: 'omml-conversion-failed' })
    expect(result.get('f0003')).toEqual({ latex: cases, failureReason: null })
    expect(normalizeLatex(result.get('f0003')!.latex!).latex).toMatch(/^\\begin\{cases\}/)
    expect(execFile).toHaveBeenCalledWith('configured-pandoc', ['--from=docx', '--to=json'], expect.anything(), expect.any(Function))
  })
})
