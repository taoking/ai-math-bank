import { execFile } from 'node:child_process'
import { XMLSerializer, type Element } from '@xmldom/xmldom'
import { strToU8, zipSync } from 'fflate'
import { attr, child, children, descendants, is, ns } from './xml'

const mathElements = new Set(`
  oMath r t acc bar borderBox box d eqArr f func groupChr limLow limUpp m nary phant rad
  sPre sSub sSubSup sSup e num den deg fName lim sub sup mr
  accPr barPr borderBoxPr boxPr dPr eqArrPr fPr funcPr groupChrPr limLowPr limUppPr mPr naryPr
  phantPr radPr sPrePr sSubPr sSubSupPr sSupPr ctrlPr argPr argSz aln alnScr baseJc
  begChr brk brkBin brkBinSub cGp cGpRule chr count defJc degHide diff dispDef endChr grow
  hideBot hideLeft hideRight hideTop interSp intLim intraSp jc limLoc lit lMargin maxDist mc mcJc
  mcPr mcs naryLim noBreak nor objDist opEmu plcHide pos postSp preSp rMargin rPr scr sepChr
  shp show smallFrac strikeBLTR strikeH strikeTLBR strikeV sty subHide supHide transp type
  vertJc wrapIndent wrapRight zeroAsc zeroDesc zeroWid rowSp rowSpRule
`.trim().split(/\s+/))

interface OmmlRequest { id: string; xml: string }
type OmmlResult = { latex: string; failureReason: null } | { latex: null; failureReason: string }

export function serializeOmml(node: Element, signal?: AbortSignal): string | null {
  // Pandoc can omit unknown constructs and still return partial math.
  const queue = children(node)
  for (let index = 0; index < queue.length; index++) {
    signal?.throwIfAborted()
    const next = queue[index]!
    if (is(next, ns.w, 'rPr') || is(next, ns.w, 'proofErr')) continue
    const name = next.localName
    if (!name || !is(next, ns.m, name) || !mathElements.has(name)) return null
    queue.push(...children(next))
  }

  const clone = node.cloneNode(true) as Element
  for (const run of descendants(clone, ns.m, 'r')) {
    const props = child(run, 'rPr', ns.m)
    if (!props) continue
    let normal = child(props, 'nor', ns.m)
    if (normal && /^(?:0|false|off)$/.test(attr(normal, 'val', ns.m) ?? '')) {
      props.removeChild(normal)
      normal = undefined
    }
    const text = child(run, 't', ns.m)?.textContent ?? ''
    const script = attr(child(props, 'scr', ns.m), 'val', ns.m)
    if (!normal && run.ownerDocument && (!script || script === 'roman') &&
        attr(child(props, 'sty', ns.m), 'val', ns.m) === 'p' && /^[a-z]+$/i.test(text)) {
      // Pandoc preserves m:nor as upright text, but drops plain style on Latin units.
      props.appendChild(run.ownerDocument.createElementNS(run.namespaceURI, run.prefix ? run.prefix + ':nor' : 'nor'))
    }
  }
  return new XMLSerializer().serializeToString(clone)
    .replace(/(\sxmlns(?::[^\s=]+)?=")([^"]+)"/g, (declaration, start: string, uri: string) => {
      if (uri === ns.strictM) return start + ns.m + '"'
      if (uri === ns.strictW) return start + ns.w + '"'
      return declaration
    })
}

function ommlPackage(requests: OmmlRequest[]): Uint8Array {
  const body = requests.map(({ id, xml }) => `<w:p><w:r><w:t>mathbank-${id}</w:t></w:r>${xml}</w:p>`).join('')
  return zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${ns.r}/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns.w}" xmlns:m="${ns.m}"><w:body>${body}</w:body></w:document>`)
  }, { level: 1 })
}

function pandoc(executable: string, requests: OmmlRequest[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, ['--from=docx', '--to=json'], {
      signal, timeout: 30_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true
    }, (error, stdout) => error ? reject(error) : resolve(stdout))
    // A launch error or early exit is reported by execFile.
    child.stdin?.on('error', () => {})
    child.stdin?.end(ommlPackage(requests))
  })
}

function convertedMath(output: string): Map<string, string> {
  const result = new Map<string, string>()
  const parsed = JSON.parse(output) as { blocks?: { t?: string; c?: { t?: string; c?: unknown }[] }[] }
  for (const block of parsed.blocks ?? []) {
    if (block.t !== 'Para' || !Array.isArray(block.c)) continue
    const [marker, ...rest] = block.c
    if (marker?.t !== 'Str' || typeof marker.c !== 'string' || !/^mathbank-f\d+$/.test(marker.c)) continue
    const math = rest.filter(item => item.t === 'Math')
    if (math.length !== 1 || !Array.isArray(math[0]?.c) || rest.some(item =>
      item.t !== 'Math' && item.t !== 'Space' && !(item.t === 'Str' && item.c === '\u200b'))) continue
    const latex = math[0].c[1]
    // A trailing TeX control space must keep the space after its backslash.
    if (typeof latex === 'string' && latex.trim()) {
      result.set(marker.c.slice('mathbank-'.length), latex.trimStart().replace(/(?<!\\)\s+$/, ''))
    }
  }
  return result
}

/** Run Pandoc only on extracted math, without document relationships or embedded files. */
export async function convertOmml(requests: OmmlRequest[], executable?: string, signal?: AbortSignal): Promise<Map<string, OmmlResult>> {
  const result = new Map<string, OmmlResult>()
  for (let offset = 0; offset < requests.length; offset += 128) {
    signal?.throwIfAborted()
    const batch = requests.slice(offset, offset + 128)
    let failureReason = 'omml-pandoc-unavailable'
    let latex = new Map<string, string>()
    if (executable?.trim()) {
      try {
        latex = convertedMath(await pandoc(executable, batch, signal))
        failureReason = 'omml-conversion-failed'
      } catch (error) {
        signal?.throwIfAborted()
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failureReason = 'omml-conversion-failed'
      }
    }
    for (const { id } of batch) {
      const converted = latex.get(id)
      result.set(id, converted ? { latex: converted, failureReason: null } : { latex: null, failureReason })
    }
  }
  return result
}
