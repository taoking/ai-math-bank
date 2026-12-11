import { Link, useLocation } from 'react-router'
import { findNavItem, NAV_ITEMS, type NavKey } from '../nav'
import { Icon, PenTick } from './Icon'
import { useTheme } from './ThemeProvider'

export interface NavBadge {
  count: number
  /** Tooltip, e.g. "2 个导入任务进行中". */
  title: string
  /** Green dot for work in progress (import tasks). */
  live?: boolean
}

export interface SidebarProps {
  /** Counts shown next to nav items; items without an entry (or count 0) show none. */
  badges?: Partial<Record<NavKey, NavBadge>>
}

export function Sidebar({ badges = {} }: SidebarProps): React.JSX.Element {
  const active = findNavItem(useLocation().pathname)?.key
  return (
    <aside className="sidebar">
      <div className="brand">
        <PenTick />
        <span className="brand-name">数学题库</span>
      </div>
      <nav className="nav" aria-label="主导航">
        {NAV_ITEMS.map((item) => {
          const badge = badges[item.key]
          return (
            <Link key={item.key} to={item.path} className="nav-item" aria-current={item.key === active ? 'page' : undefined}>
              <Icon name={item.icon} />
              <span className="nav-label">{item.label}</span>
              {badge && badge.count > 0 && (
                <span className={badge.live ? 'nav-badge is-live' : 'nav-badge'} title={badge.title}>
                  {badge.count}
                </span>
              )}
            </Link>
          )
        })}
      </nav>
      <div className="sidebar-foot">
        <ThemeSwitch />
      </div>
    </aside>
  )
}

function ThemeSwitch(): React.JSX.Element {
  const { theme, setTheme } = useTheme()
  return (
    <div className="theme-switch" role="group" aria-label="主题">
      <button type="button" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>
        <Icon name="sun" />
        浅色
      </button>
      <button type="button" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>
        <Icon name="moon" />
        深色
      </button>
    </div>
  )
}
