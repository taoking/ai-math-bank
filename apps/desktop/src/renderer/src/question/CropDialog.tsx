import { useEffect, useRef, useState } from 'react'

/** Crop rectangle as fractions (0..1) of the image. */
export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Cut `rect` out of the image at `src` with a canvas and return PNG bytes.
 * The image must be same-origin (data URL, or a custom protocol registered as
 * CORS-enabled), otherwise the canvas is tainted and export fails.
 */
export async function cropToPng(src: string, rect: CropRect): Promise<Uint8Array> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = src
  await img.decode()
  const sx = Math.round(rect.x * img.naturalWidth)
  const sy = Math.round(rect.y * img.naturalHeight)
  const sw = Math.max(1, Math.round(rect.w * img.naturalWidth))
  const sh = Math.max(1, Math.round(rect.h * img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D is not available')
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Could not encode the cropped image')
  return new Uint8Array(await blob.arrayBuffer())
}

type Drag = { kind: 'move' | 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number; start: CropRect }

const MIN = 0.04
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

function applyDrag(d: Drag, dx: number, dy: number): CropRect {
  const s = d.start
  if (d.kind === 'move') {
    return { ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) }
  }
  let { x, y } = s
  let right = s.x + s.w
  let bottom = s.y + s.h
  if (d.kind === 'nw' || d.kind === 'sw') x = clamp(s.x + dx, 0, right - MIN)
  if (d.kind === 'ne' || d.kind === 'se') right = clamp(right + dx, x + MIN, 1)
  if (d.kind === 'nw' || d.kind === 'ne') y = clamp(s.y + dy, 0, bottom - MIN)
  if (d.kind === 'sw' || d.kind === 'se') bottom = clamp(bottom + dy, y + MIN, 1)
  return { x, y, w: right - x, h: bottom - y }
}

export interface CropDialogProps {
  src: string
  onApply: (rect: CropRect) => Promise<void>
  onCancel: () => void
}

/** Modal with the image and a draggable crop box (move it, or pull a corner). */
export function CropDialog({ src, onApply, onCancel }: CropDialogProps): React.JSX.Element {
  const [rect, setRect] = useState<CropRect>({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const okRef = useRef<HTMLButtonElement>(null)

  useEffect(() => okRef.current?.focus(), [])

  const onPointerDown = (e: React.PointerEvent<HTMLElement>): void => {
    e.preventDefault()
    e.stopPropagation()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Not an active pointer (synthetic event).
    }
    const kind = (e.currentTarget.dataset.kind ?? 'move') as Drag['kind']
    drag.current = { kind, x: e.clientX, y: e.clientY, start: rect }
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    const d = drag.current
    const box = stage.current?.getBoundingClientRect()
    if (!d || !box || !box.width || !box.height) return
    setRect(applyDrag(d, (e.clientX - d.x) / box.width, (e.clientY - d.y) / box.height))
  }
  const onPointerUp = (): void => {
    drag.current = null
  }

  const apply = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await onApply(rect)
    } catch (err) {
      console.warn('crop failed', err)
      setError('裁剪失败：' + (err instanceof Error ? err.message : String(err)))
      setBusy(false)
    }
  }

  const pct = (v: number): string => `${(v * 100).toFixed(2)}%`

  return (
    <div
      className="modal-back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onCancel()
      }}
    >
      <div className="modal is-wide" role="dialog" aria-modal="true" aria-labelledby="crop-title">
        <h2 id="crop-title" className="modal-title">
          裁剪图片
        </h2>
        <div className="modal-body">
          <p>拖动虚线框或四角，框内为保留部分。原图会保留，裁剪结果另存为新图片。</p>
          <div className="crop-stage">
            <div className="crop-frame" ref={stage} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
              <img src={src} alt="待裁剪的图片" draggable={false} />
              <div
                className="crop-box"
                style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) }}
                data-kind="move"
                onPointerDown={onPointerDown}
              >
                {(['nw', 'ne', 'sw', 'se'] as const).map((k) => (
                  <i key={k} className={`crop-h crop-${k}`} data-kind={k} onPointerDown={onPointerDown} />
                ))}
              </div>
            </div>
          </div>
          {error && <p className="crop-error">{error}</p>}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn btn-primary" ref={okRef} onClick={() => void apply()} disabled={busy}>
            {busy ? '正在裁剪…' : '应用裁剪'}
          </button>
        </div>
      </div>
    </div>
  )
}
