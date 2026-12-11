import { Outlet, useLocation } from 'react-router'
import { findNavItem } from '../nav'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'

/** Sidebar + topbar around the current page (rendered by <Outlet />). */
export function AppShell(): React.JSX.Element {
  const { pathname } = useLocation()
  const title = pathname.startsWith('/questions/')
    ? (pathname.endsWith('/edit') ? '编辑题目' : '题目详情')
    : findNavItem(pathname)?.title ?? ''

  return (
    <div className="app">
      <Sidebar />
      <div className="workspace">
        <Topbar title={title} basketCount={0} />
        <Outlet />
      </div>
    </div>
  )
}
