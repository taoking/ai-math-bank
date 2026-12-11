import { Fragment } from 'react'
import { LlmSection } from './LlmSection'
import { AboutSection, AppearanceSection, DataSection, PdfEngineSection } from './sections'
import { ToolsSection, useTools } from './ToolsSection'
import '../../styles/settings.css'

/**
 * Settings page (P10). Sections are listed once in `SECTIONS`; to add one,
 * write a component taking `{ id }` and add an entry. The index on the right
 * scrolls within the page (no hash links: the hash is the router's).
 */
interface SectionDef {
  id: string
  label: string
}

const SECTIONS = [
  { id: 'settings-llm', label: '大模型服务' },
  { id: 'settings-pdf', label: 'PDF 版面引擎' },
  { id: 'settings-tools', label: '外部工具' },
  { id: 'settings-data', label: '数据' },
  { id: 'settings-appearance', label: '外观' },
  { id: 'settings-about', label: '关于' }
] as const satisfies readonly SectionDef[]

type SectionId = (typeof SECTIONS)[number]['id']

function scrollToSection(id: SectionId): void {
  const el = document.getElementById(id)
  if (!el) return
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
}

export function SettingsPage(): React.JSX.Element {
  const tools = useTools()

  const render: Record<SectionId, React.JSX.Element> = {
    'settings-llm': <LlmSection id="settings-llm" />,
    'settings-pdf': <PdfEngineSection id="settings-pdf" tools={tools.state} />,
    'settings-tools': <ToolsSection id="settings-tools" tools={tools} />,
    'settings-data': <DataSection id="settings-data" />,
    'settings-appearance': <AppearanceSection id="settings-appearance" />,
    'settings-about': <AboutSection id="settings-about" />
  }

  return (
    <main className="page flow-page settings-page" data-page="settings">
      <div className="settings-layout">
        <div className="flow-stack settings-main">
          {SECTIONS.map((s) => (
            <Fragment key={s.id}>{render[s.id]}</Fragment>
          ))}
        </div>
        <nav className="settings-index" aria-label="设置分区">
          <ul>
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => scrollToSection(s.id)}>
                  {s.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </main>
  )
}
