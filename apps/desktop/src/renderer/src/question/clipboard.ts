/** The parts of DataTransfer the paste check needs (easy to fake in tests). */
export interface ClipboardLike {
  getData(format: string): string
  readonly files: ArrayLike<File>
}

/**
 * Image files to import as a pasted screenshot, or [] to let the editor paste
 * the text/HTML instead. Word and Excel put a picture of the copied range on
 * the clipboard next to the text; that must paste as text. A clipboard
 * containing image files and their filenames (e.g. from Finder) counts as images.
 */
export function pastedImages(data: ClipboardLike | null | undefined): File[] {
  if (!data) return []
  const images = Array.from(data.files).filter((f) => f.type.startsWith('image/'))
  if (!images.length) return []
  const names = data.getData('text/plain').trim().split(/\r?\n/).map((name) => name.trim())
  if (names.every((name) => images.some((file) => file.name === name))) return images
  return clipboardHasText(data) ? [] : images
}

export function clipboardHasText(data: Pick<ClipboardLike, 'getData'>): boolean {
  if (data.getData('text/plain').trim()) return true
  const html = data.getData('text/html')
  if (!html.trim()) return false
  const visible = html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|#0*160|#x0*a0);/gi, ' ') // non-breaking spaces
    .trim()
  return visible.length > 0
}
