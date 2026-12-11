import type { IconName } from '../nav'

// Inline SVG icons (stroke = currentColor), paths copied from the prototype shell.js.
const ICON_PATHS: Record<IconName, React.JSX.Element> = {
  bank: (
    <>
      <path d="M4 5.5h11M4 10h11M4 14.5h7" />
      <rect x="2" y="2.5" width="15" height="15" rx="2" />
    </>
  ),
  import: (
    <>
      <path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5" />
      <path d="M3.5 13v2.5a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V13" />
    </>
  ),
  review: <path d="M4 10.5 8 14.5 16 5.5" />,
  papers: (
    <>
      <path d="M6 2.5h6.5L16 6v11.5H6z" />
      <path d="M12.5 2.5V6H16M8.5 10h5M8.5 13h5" />
      <path d="M4 5v13.5h9" />
    </>
  ),
  exports: (
    <>
      <path d="M10 2.5a7.5 7.5 0 1 0 7.5 7.5" />
      <path d="M10 6v4l2.5 2.5" />
    </>
  ),
  taxonomy: (
    <>
      <path d="M3.5 4h5M3.5 4v12M3.5 10h5M3.5 16h5" />
      <rect x="9.5" y="2" width="7" height="4" rx="1" />
      <rect x="9.5" y="8" width="7" height="4" rx="1" />
      <rect x="9.5" y="14" width="7" height="4" rx="1" />
    </>
  ),
  settings: (
    <>
      <circle cx="10" cy="10" r="2.6" />
      <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" />
    </>
  ),
  basket: (
    <>
      <path d="M3 7.5h14l-1.4 8.2a1.5 1.5 0 0 1-1.5 1.3H5.9a1.5 1.5 0 0 1-1.5-1.3z" />
      <path d="M7 7.5 9 3M13 7.5 11 3M8 11v3M12 11v3" />
    </>
  ),
  sun: (
    <>
      <circle cx="10" cy="10" r="3.2" />
      <path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3" />
    </>
  ),
  moon: <path d="M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z" />
}

export function Icon({ name }: { name: IconName }): React.JSX.Element {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      {ICON_PATHS[name]}
    </svg>
  )
}

/** Red-pen tick: brand mark, and later the "in basket" mark. Uneven on purpose. */
export function PenTick(): React.JSX.Element {
  return (
    <svg className="pen-tick" viewBox="0 0 32 26" aria-hidden="true">
      <path d="M3 14.5c2.6 1.4 5 3.8 7.2 8 3.3-8.4 9.6-15.2 18.8-20.5" />
    </svg>
  )
}
