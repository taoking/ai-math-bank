import { HashRouter, Navigate, Route, Routes } from 'react-router'
import { AppShell } from './components/AppShell'
import { ThemeProvider } from './components/ThemeProvider'
import { DEFAULT_PATH, NAV_ITEMS } from './nav'
import { EditorDemoPage } from './pages/dev/EditorDemoPage'
import { PlaceholderPage } from './pages/PlaceholderPage'
import { SettingsPage } from './pages/settings/SettingsPage'

/**
 * Hash routing only: the main process accepts IPC solely from index.html, so a
 * path-based router (BrowserRouter) would break every IPC call once packaged.
 */
export function App(): React.JSX.Element {
  return (
    <ThemeProvider>
      <HashRouter>
        <Routes>
          {/* Hidden developer page, not in the sidebar. */}
          <Route path="/dev/editor" element={<EditorDemoPage />} />
          <Route element={<AppShell />}>
            <Route index element={<Navigate to={DEFAULT_PATH} replace />} />
            {NAV_ITEMS.map((item) => (
              <Route
                key={item.key}
                path={item.path}
                element={item.key === 'settings' ? <SettingsPage /> : <PlaceholderPage item={item} />}
              />
            ))}
            <Route path="*" element={<Navigate to={DEFAULT_PATH} replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </ThemeProvider>
  )
}
