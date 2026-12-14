/*
 * Infinia UI primitives — written for this project. @cherrystudio/ui has no
 * counterpart for these (card F0.2); the visual source of truth is
 * the ui-v1 mockup (archived outside the repository) with the ui-v1 mockup (archived outside the repository)
 * (.rail .item, .status-dot, .step .g / .step .tag) and tokens.css.
 *
 * Rules baked into this file:
 *   - Colors come only from theme CSS variables (tokens.css mapped through
 *     theme.css), so both themes follow tokens.css. Hex/rgb literals are
 *     forbidden here and asserted absent by primitives.test.tsx.
 *   - Visible text (labels) always arrives via props: user-facing copy lives
 *     in the frontend i18n layer, never in this package.
 *   - Geometry (sizes, radii) is structural, so it is the only place where
 *     literal values appear; they mirror the mockup and carry no color.
 */
import type { ButtonHTMLAttributes, ReactNode } from 'react'

/**
 * Narrow, presentation-only projection of the plan §2.3 session status.
 * packages/ui must not import @infinia/v2-client (architecture.json
 * ui.mayImport), so callers map their richer SessionView.status onto these
 * tones: running → blue, awaiting-approval → honey, ok → green, everything
 * else → neutral.
 */
export type SessionStatusTone = 'running' | 'awaiting-approval' | 'ok' | 'neutral'

const STATUS_DOT_COLOR: Record<SessionStatusTone, string> = {
  running: 'bg-[color:var(--info)]',
  'awaiting-approval': 'bg-[color:var(--accent)]',
  ok: 'bg-[color:var(--success)]',
  neutral: 'bg-[color:var(--text-3)]',
}

export interface StatusDotProps {
  /** Session status projection; decides the dot color. */
  tone: SessionStatusTone
  /** Accessible name; supply the localized status text (e.g. "运行中"). */
  label: string
  className?: string
}

/** Small status dot used in the session list and activity rows (7px circle). */
export function StatusDot({ tone, label, className }: StatusDotProps) {
  return (
    <span
      role="img"
      aria-label={label}
      data-tone={tone}
      className={['inline-block h-[7px] w-[7px] shrink-0 rounded-full', STATUS_DOT_COLOR[tone], className]
        .filter(Boolean)
        .join(' ')}
    />
  )
}

/** The four tool effects shown in the activity ledger (read/write/execute/network). */
export type EffectKind = 'read' | 'write' | 'execute' | 'network'

/**
 * Colors follow the mockup: read is neutral gray (outlined), write is the
 * honey brand color, execute is danger red (the risky effect), network is
 * info blue.
 */
const EFFECT_BADGE_COLOR: Record<EffectKind, string> = {
  read: 'border border-[color:var(--border)] bg-[color:var(--bg)] text-[color:var(--text-2)]',
  write: 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]',
  execute: 'bg-[color:var(--danger-soft)] text-[color:var(--danger)]',
  network: 'bg-[color:var(--info-soft)] text-[color:var(--info)]',
}

export interface EffectBadgeProps {
  /** Tool effect; decides the badge color. */
  effect: EffectKind
  /** Badge text; supply the localized label (e.g. "联网"). */
  children: ReactNode
  className?: string
}

/** Pill-shaped badge labelling a tool effect (读取 / 写入 / 执行 / 联网). */
export function EffectBadge({ effect, children, className }: EffectBadgeProps) {
  return (
    <span
      data-effect={effect}
      className={[
        'inline-flex items-center whitespace-nowrap rounded-full px-2 py-[1px] text-[length:var(--fs-12)]',
        EFFECT_BADGE_COLOR[effect],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </span>
  )
}

export interface IconCircleProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Icon content, typically a lucide-react icon; sized to 20px here. */
  icon: ReactNode
  /**
   * Accessible name and tooltip text; supply the localized label
   * (e.g. "会话"). The button stays keyboard-reachable natively.
   */
  label: string
  /** Marks the active navigation item (aria-current + honey styling). */
  current?: boolean
  /** Collapsed rail renders a smaller, circular button. */
  collapsed?: boolean
}

const ICON_CIRCLE_BASE = [
  'inline-flex shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0',
  'transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none',
  '[&_svg]:h-5 [&_svg]:w-5',
].join(' ')

/**
 * Icon button for the left navigation rail. Expanded it is the 42px
 * rounded-square from the mockup; collapsed it shrinks to a 36px circle.
 */
export function IconCircle({
  icon,
  label,
  current = false,
  collapsed = false,
  className,
  title,
  type = 'button',
  ...rest
}: IconCircleProps) {
  const size = collapsed ? 'h-9 w-9 rounded-full' : 'h-[42px] w-[42px] rounded-[14px]'
  const tone = current
    ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
    : 'bg-transparent text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'
  return (
    <button
      type={type}
      title={title ?? label}
      aria-label={label}
      aria-current={current ? 'true' : undefined}
      data-current={current ? 'true' : undefined}
      data-collapsed={collapsed ? 'true' : undefined}
      className={[ICON_CIRCLE_BASE, size, tone, className].filter(Boolean).join(' ')}
      {...rest}
    >
      {icon}
    </button>
  )
}
