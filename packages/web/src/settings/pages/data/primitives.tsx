// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: restyled from the upstream
// SettingsPrimitives token classes to the Infinia design tokens
// (var(--text)/var(--border)/var(--fs-*)); card variant re-measured per
// R128 ③④ (card R9.4): 14px radius, no shadow, 16px/14px padding owned by
// the card (pad={false} strips it), 32px rows, 13.5px/20 row labels;
// tooltips replaced with a local hover title, upstream RowFlex compositions
// folded into plain flex rows.
/*
 * Shared card primitives for the Cherry-styled settings pages of card U7
 * (specs/web/SPEC.md R91–R94; metrics per R128 ③④): the SettingCard card /
 * row / divider rhythm Cherry's settings pages share — card = bordered
 * rounded unshadowed card with a 14px/20 semibold title, rows = label left
 * / control right over hairline separators. The appearance page (card U2)
 * carries its own copy; these stay neutral so the shortcuts/data/usage/
 * archive pages can share one source.
 */
import type { ReactNode } from 'react'

import { InfoIcon } from './icons.js'

/** The bordered card every group on the page lives in; owns its padding. */
export function SettingCard({
  children,
  testId,
  className = '',
  pad = true,
}: {
  children: ReactNode
  testId?: string | undefined
  /** Spacing/layout extras; the padding itself comes from `pad`. */
  className?: string | undefined
  /** False for cards that sit edge-to-edge (tables) — no padding at all. */
  pad?: boolean | undefined
}): ReactNode {
  const base = 'rounded-xl border border-[color:var(--border)] bg-[color:var(--bg)]' + (pad ? ' px-4 py-3.5' : '')
  return (
    <div
      data-part="settings-card"
      data-testid={testId}
      className={`${base} ${className}`.trimEnd()}
    >
      {children}
    </div>
  )
}

/** The 14px/20 semibold group title (数据 / 归档 / 概览 …). */
export function SettingCardTitle({ children, testId }: { children: ReactNode; testId?: string | undefined }): ReactNode {
  return (
    <div
      data-part="settings-card-title"
      data-testid={testId}
      className="flex select-none items-center justify-between text-[length:var(--fs-14)] font-semibold leading-5 text-[color:var(--text)]"
    >
      {children}
    </div>
  )
}

/** Hairline separator between rows, as upstream's SettingDivider. */
export function SettingCardDivider(): ReactNode {
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      className="my-3 h-px w-full border-t-[0.5px] border-solid border-[color:var(--border)]"
    />
  )
}

/** One row: label left, control right, 32px min height, wraps on narrow widths. */
export function SettingCardRow({
  children,
  testId,
  className = '',
}: {
  children: ReactNode
  testId?: string | undefined
  className?: string | undefined
}): ReactNode {
  return (
    <div
      data-part="settings-card-row"
      data-testid={testId}
      className={`flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-2 ${className}`}
    >
      {children}
    </div>
  )
}

/** The 13.5px/20 row label, optionally with a hover hint (the ⓘ tooltip). */
export function SettingCardRowTitle({
  children,
  hint,
}: {
  children: ReactNode
  hint?: string | undefined
}): ReactNode {
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-[length:var(--fs-13-5)] leading-5 text-[color:var(--text)]">
      <span className="min-w-0 truncate">{children}</span>
      {hint !== undefined && hint !== '' ? (
        <span className="flex shrink-0 cursor-help text-[color:var(--text-3)]" title={hint} data-part="row-hint">
          <InfoIcon />
        </span>
      ) : null}
    </div>
  )
}
