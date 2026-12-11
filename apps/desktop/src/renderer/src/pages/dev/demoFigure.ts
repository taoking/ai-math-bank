/**
 * Draw the demo question's figure (a number line with points A and B) as a PNG,
 * like a figure cut from a scanned paper: black ink on white, whatever the theme.
 */
export async function drawNumberLinePng(): Promise<Uint8Array> {
  const scale = 2
  const w = 300
  const h = 70
  const canvas = document.createElement('canvas')
  canvas.width = w * scale
  canvas.height = h * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D is not available')
  const root = getComputedStyle(document.documentElement)
  const paper = root.getPropertyValue('--c-sheet-paper').trim()
  const ink = root.getPropertyValue('--c-sheet-ink').trim()
  ctx.scale(scale, scale)
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = ink
  ctx.fillStyle = ink
  ctx.lineWidth = 1.2

  const y = 32
  const unit = 40 // px per 1
  const x0 = 150 // where 0 sits
  const at = (v: number): number => x0 + v * unit
  // Axis with arrow.
  ctx.beginPath()
  ctx.moveTo(14, y)
  ctx.lineTo(w - 12, y)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(w - 12, y)
  ctx.lineTo(w - 20, y - 4)
  ctx.lineTo(w - 20, y + 4)
  ctx.closePath()
  ctx.fill()
  // Ticks at integers.
  ctx.font = '13px "Times New Roman", serif'
  ctx.textAlign = 'center'
  for (let v = -3; v <= 3; v++) {
    ctx.beginPath()
    ctx.moveTo(at(v), y)
    ctx.lineTo(at(v), y - 5)
    ctx.stroke()
  }
  ctx.fillText('0', at(0), y + 18)
  // Points A (-2) and B (1/2).
  for (const [v, name] of [
    [-2, 'A'],
    [0.5, 'B']
  ] as const) {
    ctx.beginPath()
    ctx.arc(at(v), y, 3, 0, Math.PI * 2)
    ctx.fill()
    ctx.font = 'italic 14px "Times New Roman", serif'
    ctx.fillText(name, at(v), y - 10)
  }
  ctx.font = 'italic 13px "Times New Roman", serif'
  ctx.fillText('a', at(-2), y + 18)
  ctx.fillText('b', at(0.5), y + 18)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Could not encode the demo figure')
  return new Uint8Array(await blob.arrayBuffer())
}
