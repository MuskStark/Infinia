import type { ReactNode } from 'react'

/** The Email Center App's inline line icons — no icon library, stroke styling in .ml-ico. */

function icon(paths: ReactNode): (props: { className?: string }) => ReactNode {
  return function Icon({ className }: { className?: string }) {
    return (
      <svg className={className === undefined ? 'ml-ico' : `ml-ico ${className}`} viewBox="0 0 24 24" aria-hidden="true">
        {paths}
      </svg>
    )
  }
}

export const ChevronDown = icon(<path d="m6 9 6 6 6-6" />)

export const ChevronRight = icon(<path d="m9 6 6 6-6 6" />)

export const Check = icon(<path d="M20 6 9 17l-5-5" />)

export const Alert = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v4" />
    <path d="M12 16h.01" />
  </>,
)

export const Info = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5" />
    <path d="M12 8h.01" />
  </>,
)

export const CheckCircle = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="m8.5 12.5 2.5 2.5 4.5-5" />
  </>,
)

export const Search = icon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </>,
)

export const Plus = icon(
  <>
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </>,
)

export const Close = icon(
  <>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </>,
)

export const Trash = icon(
  <>
    <path d="M3 6h18" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
  </>,
)

export const Paperclip = icon(<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />)

export const Computer = icon(
  <>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M12 16v4" />
    <path d="M8 20h8" />
  </>,
)

export const Download = icon(
  <>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="m7 10 5 5 5-5" />
    <path d="M12 15V3" />
  </>,
)

export const Refresh = icon(
  <>
    <path d="M3 12a9 9 0 1 0 3-6.7" />
    <path d="M3 4v5h5" />
  </>,
)

export const AlignLeft = icon(
  <>
    <path d="M4 6h16" />
    <path d="M4 12h10" />
    <path d="M4 18h13" />
  </>,
)

export const AlignCenter = icon(
  <>
    <path d="M4 6h16" />
    <path d="M7 12h10" />
    <path d="M6 18h12" />
  </>,
)

export const AlignRight = icon(
  <>
    <path d="M4 6h16" />
    <path d="M10 12h10" />
    <path d="M7 18h13" />
  </>,
)

export const ListBullet = icon(
  <>
    <path d="M9 6h11" />
    <path d="M9 12h11" />
    <path d="M9 18h11" />
    <circle cx="4.5" cy="6" r="1" />
    <circle cx="4.5" cy="12" r="1" />
    <circle cx="4.5" cy="18" r="1" />
  </>,
)

export const ListOrdered = icon(
  <>
    <path d="M10 6h10" />
    <path d="M10 12h10" />
    <path d="M10 18h10" />
    <path d="M4 6h1v3" />
    <path d="M4 11h2v3H4z" />
    <path d="M4 17h2v3H4z" />
  </>,
)

export const LinkIcon = icon(
  <>
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </>,
)

export const TableIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 10h18" />
    <path d="M9 4v16" />
    <path d="M15 4v16" />
  </>,
)

export const Eraser = icon(
  <>
    <path d="m7 21-4-4a2 2 0 0 1 0-2.8L13.5 3.6a2 2 0 0 1 2.8 0l4.1 4.1a2 2 0 0 1 0 2.8L11 20" />
    <path d="M21 21H7" />
  </>,
)
