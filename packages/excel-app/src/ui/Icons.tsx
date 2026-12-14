import type { ReactNode } from 'react'

/** The wizard's inline line icons (specs/excel R28): no icon library, stroke styling in .xl-ico. */

function icon(paths: ReactNode): (props: { className?: string }) => ReactNode {
  return function Icon({ className }: { className?: string }) {
    return (
      <svg
        className={className === undefined ? 'xl-ico' : `xl-ico ${className}`}
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        {paths}
      </svg>
    )
  }
}

export const Sheet = icon(
  <>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
    <path d="M8 13h8" />
    <path d="M8 17h8" />
    <path d="M12 11v8" />
  </>,
)

export const Folder = icon(<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />)

export const Search = icon(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>)

export const ChevronDown = icon(<path d="m6 9 6 6 6-6" />)

export const ChevronRight = icon(<path d="m9 6 6 6-6 6" />)

export const ArrowUp = icon(<><path d="M12 19V5" /><path d="m5 12 7-7 7 7" /></>)

export const Check = icon(<path d="M20 6 9 17l-5-5" />)

export const Minus = icon(<path d="M5 12h14" />)

export const Alert = icon(<><circle cx="12" cy="12" r="9" /><path d="M12 8v4" /><path d="M12 16h.01" /></>)

export const Info = icon(<><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" /></>)

export const CheckCircle = icon(<><circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.5 2.5 4.5-5" /></>)

export const Browse = icon(
  <>
    <path d="M4 8h16" />
    <path d="M4 8v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />
    <path d="M4 8l2.2-3.4A2 2 0 0 1 7.8 4h8.4a2 2 0 0 1 1.6.6L20 8" />
    <path d="M9 13h6" />
  </>,
)

export const Plus = icon(<><path d="M12 5v14" /><path d="M5 12h14" /></>)

export const Chat = icon(<path d="M20 10.5c0 3.6-3.6 6.5-8 6.5-.9 0-1.7-.1-2.5-.3l-4 2.8.9-3.1C4.9 15.1 4 12.9 4 10.5 4 6.9 7.6 4 12 4s8 2.9 8 6.5Z" />)

export const Refresh = icon(<><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></>)

/** The monitor on its stand: the 「从电脑中选择…」 buttons (specs/excel R36, card R9.9). */
export const Computer = icon(
  <>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M12 16v4" />
    <path d="M8 20h8" />
  </>,
)
