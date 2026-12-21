import type { ReactNode } from 'react'

/** Small stroke icons drawn like the design system's (24x24, currentColor). */
function Icon({ children, label }: { children: ReactNode; label?: string }): ReactNode {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      aria-hidden={label === undefined}
      aria-label={label}
      focusable="false"
      className="qs-ico"
    >
      {children}
    </svg>
  )
}

export function Alert(): ReactNode {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5" />
      <path d="M12 16.5v.5" />
    </Icon>
  )
}

export function FileIcon(): ReactNode {
  return (
    <Icon>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </Icon>
  )
}

export function Computer(): ReactNode {
  return (
    <Icon>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8" />
      <path d="M12 16v4" />
    </Icon>
  )
}

export function Play(): ReactNode {
  return (
    <Icon>
      <path d="M8 5.5v13l10-6.5z" />
    </Icon>
  )
}

export function Pause(): ReactNode {
  return (
    <Icon>
      <path d="M9 5v14" />
      <path d="M15 5v14" />
    </Icon>
  )
}

export function Replay(): ReactNode {
  return (
    <Icon>
      <path d="M4 5v6h6" />
      <path d="M4.5 11a8 8 0 1 0 2-6.5" />
    </Icon>
  )
}

export function Exit(): ReactNode {
  return (
    <Icon>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </Icon>
  )
}

export function Download(): ReactNode {
  return (
    <Icon>
      <path d="M12 4v11" />
      <path d="m7 12 5 5 5-5" />
      <path d="M5 20h14" />
    </Icon>
  )
}

export function Refresh(): ReactNode {
  return (
    <Icon>
      <path d="M20 5v6h-6" />
      <path d="M19.5 11a8 8 0 1 0-2 6.5" />
    </Icon>
  )
}
