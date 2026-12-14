/*
 * Stroke icons for the U7 settings pages (card U7, specs/web/SPEC.md
 * R91–R94): shared by the shortcuts toolbar, the data submenu/panel, the
 * usage panels and the archive rows. Same geometry contract as
 * settings/navIcons.tsx (24x24 viewBox, currentColor stroke, fill none,
 * round joins, no local colors — the surrounding text color drives the
 * stroke; web pages never import lucide-react, R44/R85 口径). The glyphs
 * follow Cherry Studio's lucide set (AGPL-3.0, read-only reference:
 * redrawn in our stroke convention; the note-service marks are simplified
 * abstract equivalents — we do not ship brand artwork).
 */
import type { ReactNode } from 'react'

function Glyph({ children, size = 16 }: { children: ReactNode; size?: number | undefined }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

function Dot({ cx, cy }: { cx: number; cy: number }): ReactNode {
  return <circle cx={cx} cy={cy} r={1.2} fill="currentColor" stroke="none" />
}

/** Info circle — hint tooltip trigger (the ⓘ next to row labels). */
export function InfoIcon({ size = 12 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <circle cx="12" cy="12" r="9.25" />
      <path d="M12 11v5.5" />
      <path d="M12 7.75h.01" />
    </Glyph>
  )
}

/** Chevron down — select trigger affordance. */
export function ChevronDownIcon({ size = 14 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="m6 9 6 6 6-6" />
    </Glyph>
  )
}

/** Magnifier — the collapsible shortcuts search. */
export function SearchIcon({ size = 14 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <circle cx="11" cy="11" r="7.5" />
      <path d="m21 21-4.3-4.3" />
    </Glyph>
  )
}

/** Three shrinking lines — the shortcuts group filter. */
export function FilterIcon({ size = 14 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M3 6h18" />
      <path d="M7 12h10" />
      <path d="M10 18h4" />
    </Glyph>
  )
}

/** Three dots — the row/toolbar overflow menus. */
export function MoreIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <Dot cx={5} cy={12} />
      <Dot cx={12} cy={12} />
      <Dot cx={19} cy={12} />
    </Glyph>
  )
}

/** Hooked arrow — reset one binding back to its default. */
export function UndoIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </Glyph>
  )
}

/** Counter-clockwise arrow — restore an archived session. */
export function RestoreIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </Glyph>
  )
}

/** Trash can — permanent delete. */
export function TrashIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </Glyph>
  )
}

/** Folder with a gear — the 数据目录 and 本地备份 submenu entries. */
export function FolderGearIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
      <circle cx="12" cy="13" r="2.25" />
      <path d="M12 9.5v1.25" />
      <path d="M12 15.25v1.25" />
    </Glyph>
  )
}

/** Cloud with an up arrow — WebDAV. */
export function CloudUploadIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24" />
      <path d="M12 12v8" />
      <path d="m16 16-4-4-4 4" />
    </Glyph>
  )
}

/** Cloud with two dots — 坚果云 (Nutstore), abstract mark. */
export function NutstoreIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M17.5 19a4.5 4.5 0 0 0 .34-8.99A6.5 6.5 0 0 0 5.2 12.36 4 4 0 0 0 6.5 19Z" />
      <Dot cx={9.5} cy={15} />
      <Dot cx={14.5} cy={15} />
    </Glyph>
  )
}

/** Stacked racks — S3 兼容云存储. */
export function ServerIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <rect x="2.5" y="3.5" width="19" height="7" rx="2" />
      <rect x="2.5" y="13.5" width="19" height="7" rx="2" />
      <Dot cx={6.5} cy={7} />
      <Dot cx={6.5} cy={17} />
    </Glyph>
  )
}

/** Arrow into a tray — 导入外部应用数据. */
export function ImportIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M12 3v10" />
      <path d="m8 9 4 4 4-4" />
      <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    </Glyph>
  )
}

/** Folder with an outgoing arrow — 导出菜单设置. */
export function FolderOutputIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
      <path d="M8 13h6" />
      <path d="m11 10 3 3-3 3" />
    </Glyph>
  )
}

/** Document with text lines — Markdown 导出. */
export function FileTextIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M15 2v5h5" />
      <path d="M9 13h6" />
      <path d="M9 17h6" />
    </Glyph>
  )
}

/** Square with an N stroke — Notion (abstract mark). */
export function NotionIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M9 16V8l6 8V8" />
    </Glyph>
  )
}

/** Open book — 语雀 (Yuque), abstract mark. */
export function YuqueIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M12 6c-1.5-1.4-3.8-2-7-2v14c3.2 0 5.5.6 7 2 1.5-1.4 3.8-2 7-2V4c-3.2 0-5.5.6-7 2Z" />
      <path d="M12 6v14" />
    </Glyph>
  )
}

/** Pen nib — Joplin (abstract mark). */
export function JoplinIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="m16 4 4 4L9 19H5v-4Z" />
      <path d="m13.5 6.5 4 4" />
    </Glyph>
  )
}

/** Faceted gem — Obsidian (abstract mark). */
export function ObsidianIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M12 3 7 7.5 8.5 19l7-2L17.5 8Z" />
      <path d="M12 3v7.5" />
      <path d="m8.5 19 3.5-8.5" />
    </Glyph>
  )
}

/** Linked diamonds — 思源笔记 (Siyuan), abstract mark. */
export function SiyuanIcon({ size = 16 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="m9 5-5 7 5 7" />
      <path d="m15 5 5 7-5 7" />
      <path d="M9 5h6" />
      <path d="M9 19h6" />
    </Glyph>
  )
}

/** Floppy — the 备份 button. */
export function SaveIcon({ size = 14 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
      <path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7" />
      <path d="M7 3v4a1 1 0 0 0 1 1h7" />
    </Glyph>
  )
}

/** Open folder — the 恢复 button. */
export function FolderOpenIcon({ size = 14 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
    </Glyph>
  )
}

/** Speech bubble — archived session rows. */
export function SessionIcon({ size = 18 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
    </Glyph>
  )
}
