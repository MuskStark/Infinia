/*
 * Stroke icons for the conversation view (card U9; specs/web R95-R99). Same
 * geometry contract as the header/layout icons: 24x24 viewBox, currentColor
 * stroke, fill none, round caps and joins; sizes and colors are the caller's.
 * The set mirrors the glyphs Cherry Studio's message bar, tool headers and
 * composer toolbar draw in the same slots (messageMenuBarActions.tsx icons,
 * ToolHeader.tsx TOOL_HEADER_UI, toolbarManifests.tsx — design reference
 * only, geometry hand-drawn to this repo's convention).
 */
import type { ReactNode } from 'react'

export function Glyph({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {children}
    </svg>
  )
}

/** Two overlapping rounded squares — the copy action (Cherry CopyIcon slot). */
export function CopyIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
    </Glyph>
  )
}

/** A check mark — the copied confirmation (replaces the copy glyph for 2s). */
export function CheckIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="m5 13 4.5 4.5L19 7" />
    </Glyph>
  )
}

/** Speaker with sound arcs — read aloud (Cherry Volume2 slot; unwired). */
export function VolumeIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M11 5 6.5 8.5H3v7h3.5L11 19V5Z" />
      <path d="M15 9.5a4 4 0 0 1 0 5M17.5 7a8 8 0 0 1 0 10" />
    </Glyph>
  )
}

/** Circular arrow — regenerate (Cherry RefreshIcon slot). */
export function RefreshIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
      <path d="M20 3.5V8h-4.5" />
    </Glyph>
  )
}

/** "A" with translation strokes — translate (Cherry Languages slot). */
export function LanguagesIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M4 5h7M7.5 3v2M5.5 5c.8 3.4 3 6.4 6 8M9.5 5c-.8 3.4-3 6.4-6 8M13 20l4-9 4 9M14.5 17h5" />
    </Glyph>
  )
}

/** Pen on the bubble side — the user edit entry (Cherry EditIcon slot). */
export function EditPenIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" />
      <path d="m17.5 3.5 3 3L11 16l-4 1 1-4 9.5-9.5Z" />
    </Glyph>
  )
}

/** Warning triangle — the failure state (error card + failed tool pill). */
export function AlertTriangleIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M10.3 4.2 2.9 17.1A1.9 1.9 0 0 0 4.6 20h14.8a1.9 1.9 0 0 0 1.7-2.9L13.7 4.2a1.9 1.9 0 0 0-3.4 0Z" />
      <path d="M12 9.5V14M12 16.8v.2" />
    </Glyph>
  )
}

/** Right chevron — the error card's 详情 affordance (Cherry ChevronRight slot). */
export function ChevronRightIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="m9 18 6-6-6-6" />
    </Glyph>
  )
}

/** Two-line X — the error card's hover dismiss (Cherry blocks/ErrorBlock
 * close button, R160; drawn to this set's glyph convention). */
export function CloseIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="m6 6 12 12" />
      <path d="m18 6-12 12" />
    </Glyph>
  )
}

/** Person silhouette — the user avatar glyph (chat-02 screenshot's avatar). */
export function PersonIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c.8-3.4 3.6-5.5 7-5.5s6.2 2.1 7 5.5" />
    </Glyph>
  )
}

/** Text file — read/write file tool headers. */
export function FileIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M13.5 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5L13.5 3Z" />
      <path d="M13.5 3v5.5H19M9 13h6M9 17h4" />
    </Glyph>
  )
}

/** File with a pen — edit-file tool header. */
export function FilePenIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M13.5 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4" />
      <path d="M13.5 3v5.5H19M9 13h3" />
      <path d="m14.5 17.5 5.5-5.5 2 2-5.5 5.5-2.6.6.6-2.6Z" />
    </Glyph>
  )
}

/** Folder — list-dir tool header. */
export function FolderIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M4 7a2 2 0 0 1 2-2h3.5l2 2.5H18a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z" />
    </Glyph>
  )
}

/** Magnifier — search tool header. */
export function SearchIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </Glyph>
  )
}

/** Terminal prompt — run-command tool header. */
export function TerminalIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="m7 9.5 3 2.5-3 2.5M12.5 15H17" />
    </Glyph>
  )
}

/** Checklist — todo/plan tool header. */
export function ListIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="m4 5.8 1.2 1.2L7.4 4.8M4 11.8l1.2 1.2 2.2-2.2M4 17.8l1.2 1.2 2.2-2.2" />
    </Glyph>
  )
}

/** Globe — web tool headers and the composer's web-search entry. */
export function GlobeIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.5 2.3 3.8 5.2 3.8 8.5s-1.3 6.2-3.8 8.5c-2.5-2.3-3.8-5.2-3.8-8.5s1.3-6.2 3.8-8.5Z" />
    </Glyph>
  )
}

/** Speech bubble — ask-user tool header. */
export function ChatBubbleIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M20 12a8 8 0 1 0-16 0c0 1.8.6 3.4 1.6 4.8L4.5 20l3.4-1.1A8 8 0 0 0 20 12Z" />
    </Glyph>
  )
}

/** Wrench — the fallback tool header for unmapped tool families. */
export function WrenchIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path
        d="M14.5 6.5a4.2 4.2 0 0 1 5.9-5.2l-3.2 3.2 2.3 2.3 3.2-3.2a4.2 4.2 0 0 1-5.2 5.9L8 18.8A2.1 2.1 0 1 1 5.2 16L14.5 6.5Z"
        transform="translate(-2 2) scale(0.92)"
      />
    </Glyph>
  )
}

/** Paperclip — the composer attach entry. */
export function PaperclipIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M20 11.5 12.7 18.8a4.5 4.5 0 0 1-6.4-6.4l7.6-7.6a3 3 0 0 1 4.3 4.3l-7.6 7.6a1.5 1.5 0 0 1-2.2-2.2l6.9-6.9" />
    </Glyph>
  )
}

/** Picture — the composer image attach entry. */
export function ImageIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m5.5 18 4.5-4.5 3 3 3.5-3.5 3 3" />
    </Glyph>
  )
}

/** Plus — the composer tool menu trigger. */
export function PlusIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M12 5v14M5 12h14" />
    </Glyph>
  )
}

/** Microphone — the composer dictation entry (unwired). */
export function MicIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </Glyph>
  )
}

/** Up arrow — the send action glyph (inside the filled round button). */
export function ArrowUpIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
    </Glyph>
  )
}

/** Circle with pause bars — the running stop action (Cherry CirclePause). */
export function CirclePauseIcon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M10 9.5v5M14 9.5v5" />
    </Glyph>
  )
}

/** Arrows to the outer corners — the composer's expand corner (Maximize2). */
export function Maximize2Icon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M15 3h6v6M9 21H3v-6" />
      <path d="m21 3-7 7M3 21l7-7" />
    </Glyph>
  )
}

/** Arrows to the inner corners — the expand corner's restore (Minimize2). */
export function Minimize2Icon({ className }: { className?: string }): ReactNode {
  return (
    <Glyph className={className}>
      <path d="M4 14h6v6M20 10h-6V4" />
      <path d="m14 10 7-7M3 21l7-7" />
    </Glyph>
  )
}
