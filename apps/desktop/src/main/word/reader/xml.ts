import { DOMParser, onErrorStopParsing, type Document, type Element } from '@xmldom/xmldom'
import { posix } from 'node:path'

export const ns = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
  strictW: 'http://purl.oclc.org/ooxml/wordprocessingml/main',
  strictA: 'http://purl.oclc.org/ooxml/drawingml/main',
  strictWp: 'http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing',
  strictPic: 'http://purl.oclc.org/ooxml/drawingml/picture',
  strictR: 'http://purl.oclc.org/ooxml/officeDocument/relationships',
  strictM: 'http://purl.oclc.org/ooxml/officeDocument/math',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
  o: 'urn:schemas-microsoft-com:office:office',
  v: 'urn:schemas-microsoft-com:vml'
}

const strict = new Map<string, string>([[ns.w, ns.strictW], [ns.a, ns.strictA], [ns.wp, ns.strictWp], [ns.pic, ns.strictPic],
  [ns.r, ns.strictR], [ns.m, ns.strictM]])

export function parseXml(data: Uint8Array): Document {
  // OOXML parts can be UTF-8 or UTF-16. TextDecoder strips the byte-order mark.
  const encoding = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le'
    : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-8'
  const xml = new TextDecoder(encoding, { fatal: true }).decode(data)
  if (/<!DOCTYPE/i.test(xml)) throw new Error('不支持带 DTD 的 Word XML')
  return new DOMParser({ onError: onErrorStopParsing }).parseFromString(xml, 'application/xml')
}

export function is(node: Element, namespace: string, name: string): boolean {
  return node.localName === name && (node.namespaceURI === namespace || node.namespaceURI === strict.get(namespace))
}

export function attr(node: Element | undefined, name: string, namespace = ns.w): string | null {
  const strictNamespace = strict.get(namespace)
  return node?.getAttributeNS(namespace, name) ??
    (strictNamespace ? node?.getAttributeNS(strictNamespace, name) : null) ?? null
}

export function children(node: Element): Element[] {
  const elements: Element[] = []
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1) elements.push(child as Element)
  }
  return elements
}

export function child(node: Element | undefined, name: string, namespace = ns.w): Element | undefined {
  return node && children(node).find(element => is(element, namespace, name))
}

export function descendants(node: Element, namespace: string, name: string): Element[] {
  return Array.from(node.getElementsByTagNameNS('*', name)).filter(element => is(element, namespace, name))
}

export function integer(value: string | null | undefined, fallback: number): number {
  if (!value || !/^[+-]?\d+$/.test(value)) return fallback
  const number = Number(value)
  return Number.isSafeInteger(number) ? number : fallback
}

export function readRelationships(parts: Record<string, Uint8Array>, part: string): Map<string, string> {
  const map = new Map<string, string>()
  const rels = parts[posix.join(posix.dirname(part), '_rels', posix.basename(part) + '.rels')]
  if (!rels) return map
  const root = parseXml(rels).documentElement
  for (const rel of root ? children(root) : []) {
    const id = rel.getAttribute('Id')
    const target = rel.getAttribute('Target')
    if (rel.localName !== 'Relationship' || !id || !target || rel.getAttribute('TargetMode')?.toLowerCase() === 'external') continue
    let path: string
    try {
      path = decodeURIComponent(target)
    } catch {
      continue
    }
    if (/[:\\\0?#]/.test(path) || path.startsWith('//')) continue
    // Resolve OPC part names inside the in-memory package. Never treat them as filesystem paths.
    const resolved = posix.resolve('/', posix.dirname(part), path).slice(1)
    if (Object.hasOwn(parts, resolved)) map.set(id, resolved)
    else if (Object.hasOwn(parts, posix.resolve('/', posix.dirname(part), target).slice(1))) {
      map.set(id, posix.resolve('/', posix.dirname(part), target).slice(1))
    } else map.set(id, resolved)
  }
  return map
}
