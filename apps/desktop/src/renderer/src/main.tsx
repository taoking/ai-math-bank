import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyTheme, readStoredTheme } from './theme'
import './styles/tokens.css'
import './styles/base.css'
import './styles/shell.css'

// Apply the saved theme before the first render to avoid a light/dark flash.
applyTheme(readStoredTheme(), document.documentElement)

const container = document.getElementById('root')
if (!container) throw new Error('Root element #root not found')

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
