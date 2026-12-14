// Shared page container (card U19, specs/web/SPEC.md R118 — Cherry Studio's
// structure, AGPL-3.0 read-only reference: every page root is
// `flex min-h-0 flex-1 overflow-*` inside one viewport-high clipped shell,
// and each page owns its internal scrolling). The main shell pins the
// viewport, so each route renders exactly one PageScroll as its root:
// the default variant is the page's own scroll container; `clip` is for
// pages that manage internal scroll regions (workflows, workflow run, chat)
// and must never grow a second scroller.
import type { ComponentPropsWithoutRef, ReactNode } from 'react'

const PAGE_BASE = 'min-h-0 min-w-0 flex-1'

export interface PageScrollProps extends ComponentPropsWithoutRef<'div'> {
  children?: ReactNode
  /** Pages with their own internal scroll containers clip instead of scrolling. */
  clip?: boolean
  /** Render as main for the placeholder-style pages. */
  as?: 'div' | 'main'
}

export function PageScroll({ children, clip = false, className, as = 'div', ...rest }: PageScrollProps): ReactNode {
  const Tag = as
  const classes = [PAGE_BASE, clip ? 'overflow-hidden' : 'overflow-y-auto', className]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ')
  return (
    <Tag data-part="page-scroll" className={classes} {...rest}>
      {children}
    </Tag>
  )
}
