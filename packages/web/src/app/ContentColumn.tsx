// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the column metrics of the
// upstream SettingsContentColumn / SettingsContentBody (the padding layer
// with its container-query step and the centred inner column) are rebuilt as
// a plain div with the Infinia class strings; the upstream ScrollArea, the
// theme-mode attribute and the data attribute plumbing are not taken.
/*
 * Content column (specs/web R128 ② / R129): the one way a page body sits
 * inside the rounded shell panel. Three boxes, Cherry Studio's settings
 * content column:
 *
 *   root      the query container (`@container`); scrolls unless the page
 *             owns scroll regions further down (`scroll={false}`)
 *   padding   `px-4 py-5`, stepping to `px-8 py-7` once the root is at least
 *             42rem (672px) wide — `@2xl:` is the same step as upstream's
 *             `@2xl/settings:`
 *   column    centred, as wide as `width` allows: `form` 48rem (768px),
 *             `wide` 64rem (1024px), `fill` the whole row
 *
 * A route root in the main window passes `data-part="page-scroll"` so the
 * per-route scroll contract (R118) keeps exactly one scroller; a settings
 * section passes `data-part="settings-column"`.
 */
import type { ComponentPropsWithoutRef, ReactNode } from 'react'

export type ContentColumnWidth = 'form' | 'wide' | 'fill'

/** How the column's children are spaced: card pages stack their cards 28px apart. */
export type ContentColumnGap = 'none' | 'cards'

const ROOT_BASE_CLASS = '@container flex min-h-0 min-w-0 flex-1 flex-col'

/** The padding layer: 16px / 20px, stepping to 32px / 28px from a 672px-wide root. */
export const COLUMN_PAD_CLASS = 'px-4 py-5 @2xl:px-8 @2xl:py-7'

const PAD_CLASS = `flex min-h-0 min-w-0 flex-1 flex-col ${COLUMN_PAD_CLASS}`

const COLUMN_BASE_CLASS = 'mx-auto flex w-full min-h-0 min-w-0 flex-col'

const WIDTH_CLASS: Record<ContentColumnWidth, string> = {
  form: 'max-w-3xl',
  wide: 'max-w-5xl',
  fill: 'max-w-none',
}

const GAP_CLASS: Record<ContentColumnGap, string> = {
  none: '',
  cards: 'gap-7',
}

export interface ContentColumnProps extends ComponentPropsWithoutRef<'div'> {
  children?: ReactNode
  /** Width of the centred column; `form` (768px) unless a page needs more. */
  width?: ContentColumnWidth
  gap?: ContentColumnGap
  /**
   * Whether the root is the page's scroll container (default). A page that
   * owns scroll regions further down (`min-h-0 flex-1 overflow-y-auto`
   * children) passes `false`: the root then clips, and those regions scroll.
   */
  scroll?: boolean
}

/** Joins class strings, dropping the empty ones (the package has no `cn`). */
function classes(...parts: Array<string | undefined>): string {
  return parts.filter((part) => part !== undefined && part !== '').join(' ')
}

export function ContentColumn({
  children,
  width = 'form',
  gap = 'none',
  scroll = true,
  className,
  ...rest
}: ContentColumnProps): ReactNode {
  return (
    <div
      data-part="content-column"
      className={classes(ROOT_BASE_CLASS, scroll ? 'overflow-y-auto' : 'overflow-hidden', className)}
      {...rest}
    >
      <div className={PAD_CLASS}>
        <div className={classes(COLUMN_BASE_CLASS, WIDTH_CLASS[width], GAP_CLASS[gap])}>{children}</div>
      </div>
    </div>
  )
}
