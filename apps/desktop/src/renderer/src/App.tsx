import { createHashRouter, Navigate, RouterProvider } from 'react-router'
import { AppShell } from './components/AppShell'
import { ThemeProvider } from './components/ThemeProvider'
import { DEFAULT_PATH, NAV_ITEMS } from './nav'
import { EditorDemoPage } from './pages/dev/EditorDemoPage'
import { PlaceholderPage } from './pages/PlaceholderPage'
import { QuestionBankPage } from './pages/questions/QuestionBankPage'
import { QuestionPage } from './pages/questions/QuestionPage'
import { SettingsPage } from './pages/settings/SettingsPage'

/**
 * The main process accepts IPC solely from index.html. Use a hash router with
 * navigation blocking so an editor can flush pending changes before it unmounts.
 */
const router = createHashRouter([
  { path: '/dev/editor', element: <EditorDemoPage /> },
  {
    element: <AppShell />,
    children: [
      { index: true, element: <Navigate to={DEFAULT_PATH} replace /> },
      { path: '/bank', element: <QuestionBankPage /> },
      { path: '/questions/:id', element: <QuestionPage /> },
      { path: '/questions/:id/edit', element: <QuestionPage editing /> },
      { path: '/settings', element: <SettingsPage /> },
      ...NAV_ITEMS.filter((item) => item.key !== 'bank' && item.key !== 'settings').map((item) => ({
        path: item.path,
        element: <PlaceholderPage item={item} />
      })),
      { path: '*', element: <Navigate to={DEFAULT_PATH} replace /> }
    ]
  }
])

export function App(): React.JSX.Element {
  return <ThemeProvider><RouterProvider router={router} /></ThemeProvider>
}
