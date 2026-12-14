/*
 * Stroke icons for the store page (cards R10.22 / R10.23), drawn for this
 * project — web does not depend on lucide-react and the nav rail ships its
 * own glyphs (src/nav/icons.tsx). Geometry conventions: 24x24 viewBox,
 * currentColor stroke, fill none, round joins, no text; colors and sizes
 * (the class carries `h-4 w-4` etc.) are set by the caller.
 */
import type { ReactNode } from 'react'

function StoreIcon({ children }: { children: ReactNode }) {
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
    >
      {children}
    </svg>
  )
}

/** 四格 — the「全部」catalog entry. */
export function AllIcon() {
  return (
    <StoreIcon>
      <rect x="4.5" y="4.5" width="6" height="6" rx="1.5" />
      <rect x="13.5" y="4.5" width="6" height="6" rx="1.5" />
      <rect x="4.5" y="13.5" width="6" height="6" rx="1.5" />
      <rect x="13.5" y="13.5" width="6" height="6" rx="1.5" />
    </StoreIcon>
  )
}

/** 层叠机架 — the「MCP 服务器」entry. */
export function ServerIcon() {
  return (
    <StoreIcon>
      <rect x="4" y="4.5" width="16" height="6.5" rx="1.75" />
      <rect x="4" y="13" width="16" height="6.5" rx="1.75" />
      <path d="M7.25 7.75h.01M7.25 16.25h.01" />
    </StoreIcon>
  )
}

/** 闪电 — the「技能」entry. */
export function SkillIcon() {
  return (
    <StoreIcon>
      <path d="M13 3.5 5.5 13.5h5L11 20.5l7.5-10h-5L13 3.5Z" />
    </StoreIcon>
  )
}

/** 对勾圆 — the「已安装」entry. */
export function InstalledIcon() {
  return (
    <StoreIcon>
      <circle cx="12" cy="12" r="8.25" />
      <path d="m8.5 12.25 2.5 2.5 4.75-5" />
    </StoreIcon>
  )
}

/** 拼图块 — the「扩展」link and the emoji-less package placeholder. */
export function PuzzleIcon() {
  return (
    <StoreIcon>
      <path d="M9.5 4.5a1.75 1.75 0 0 1 3.5 0V6h3a1.5 1.5 0 0 1 1.5 1.5v3h1.5a1.75 1.75 0 0 1 0 3.5H17.5v3a1.5 1.5 0 0 1-1.5 1.5h-3v-1.5a1.75 1.75 0 0 0-3.5 0V18.5h-3A1.5 1.5 0 0 1 5 17v-3h1.5a1.75 1.75 0 0 0 0-3.5H5v-3A1.5 1.5 0 0 1 6.5 6h3V4.5Z" />
    </StoreIcon>
  )
}

/** 放大镜 — the catalog search box (16px in the page). */
export function SearchIcon() {
  return (
    <StoreIcon>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </StoreIcon>
  )
}

/** 齿轮 — the store settings button. */
export function GearIcon() {
  return (
    <StoreIcon>
      <circle cx="12" cy="12" r="3.25" />
      <path d="M12 3.5v2M12 18.5v2M20.5 12h-2M5.5 12h-2M18.1 5.9l-1.4 1.4M7.3 16.7l-1.4 1.4M18.1 18.1l-1.4-1.4M7.3 7.3 5.9 5.9" />
    </StoreIcon>
  )
}

/** 盒子 — the installed view's empty state. */
export function PackageIcon() {
  return (
    <StoreIcon>
      <path d="M12 3.5 20 8v8l-8 4.5L4 16V8l8-4.5Z" />
      <path d="M4 8l8 4.5L20 8M12 12.5V20" />
    </StoreIcon>
  )
}

/** 盾牌对勾 — the permission rows (exec / network share the shield mark). */
export function ShieldIcon() {
  return (
    <StoreIcon>
      <path d="M12 3.5 19 6v6c0 4.5-3 7.5-7 8.5-4-1-7-4-7-8.5V6l7-2.5Z" />
      <path d="m9.25 12 2 2 3.5-4" />
    </StoreIcon>
  )
}

/** 加载圈 — the in-flight primary buttons (spins via the caller's class). */
export function SpinnerIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.25}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5" />
    </svg>
  )
}
