import { Icon } from '../components/Icon'
import type { NavItem } from '../nav'

/** Stand-in for a page that a later stage builds. */
export function PlaceholderPage({ item }: { item: NavItem }): React.JSX.Element {
  return (
    <main className="page" data-page={item.key}>
      <div className="state">
        <div className="state-mark">
          <Icon name={item.icon} />
        </div>
        <h2 className="empty-title">{item.title}</h2>
        <p className="empty-text">{item.summary}</p>
        <div className="later">
          <div className="later-title">
            页面建设中<span className="pill">{item.stage}</span>
          </div>
          <p>这一页在后续阶段开放。</p>
        </div>
      </div>
    </main>
  )
}
