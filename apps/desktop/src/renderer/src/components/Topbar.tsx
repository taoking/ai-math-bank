import { Icon } from './Icon'

export interface TopbarProps {
  title: string
  /** Number of questions in the basket. The basket itself arrives in S4/S5. */
  basketCount?: number
  /** Opens the basket drawer. Not wired yet (S4/S5). */
  onOpenBasket?: () => void
  /** Page-specific controls in the middle of the bar (e.g. search). */
  children?: React.ReactNode
}

export function Topbar({ title, basketCount = 0, onOpenBasket, children }: TopbarProps): React.JSX.Element {
  return (
    <header className="topbar">
      <h1 className="page-title">{title}</h1>
      <div className="topbar-slot">{children}</div>
      <button
        type="button"
        className="basket-btn"
        aria-haspopup={onOpenBasket ? 'dialog' : undefined}
        onClick={onOpenBasket}
        disabled={!onOpenBasket}
      >
        <Icon name="basket" />
        <span>{onOpenBasket ? '选题篮' : '选题篮 · S5'}</span>
        {onOpenBasket && <span className={basketCount === 0 ? 'basket-count is-zero' : 'basket-count'} aria-live="polite">
          {basketCount}
        </span>}
      </button>
    </header>
  )
}
