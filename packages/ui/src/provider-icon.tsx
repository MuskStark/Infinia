// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: rebuilt for the Infinia primitives — the upstream ProviderAvatar's resolve/useIcon/initials structure is kept, but its HeroUI Avatar wrapper, color-from-name hashing, logo upload (logoSrc) and display-context sizing branches were dropped; the fallback is a plain token-styled letter avatar and the label arrives via props.
import { resolveProviderIconRef, useIcon } from '@cherrystudio/ui/icons'
import type { ReactNode } from 'react'

/**
 * The provider brand-icon bridge (card C0): a preset id (from the provider
 * preset catalogue) resolves to the vendored brand icon exposed by the
 * upstream `@cherrystudio/ui/icons` subpath (MIT; see PORT-PLAN.md §3 — the
 * icons are NOT in the registry data, they live in the vendored UI package).
 * The icon loads asynchronously; the letter-avatar fallback covers the
 * loading window and any unknown id. Colors come only from theme CSS
 * variables (same rule as primitives.tsx); visible text arrives via props.
 */
export interface ProviderIconProps {
  /** The preset id (e.g. `anthropic`); also picks the vendored icon. */
  presetId: string
  /** Accessible name; supply the localized provider display name. */
  name?: string
  /** Size/shape live with the caller; only the glyph is fixed here. */
  className?: string
}

/** Brand icon for a provider preset id, falling back to a letter avatar. */
export function ProviderIcon({ presetId, name, className }: ProviderIconProps): ReactNode {
  const label = name ?? presetId
  const Icon = useIcon(resolveProviderIconRef(presetId))
  if (Icon !== undefined) {
    return (
      <Icon
        role="img"
        aria-label={label}
        data-provider-icon={presetId}
        className={['h-5 w-5 shrink-0', className].filter(Boolean).join(' ')}
      />
    )
  }
  return (
    <span
      role="img"
      aria-label={label}
      data-provider-icon={presetId}
      data-provider-icon-fallback="true"
      className={[
        'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full',
        'bg-[color:var(--bg-subtle)] text-[length:var(--fs-12)] text-[color:var(--text-2)]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {label.charAt(0).toUpperCase()}
    </span>
  )
}
