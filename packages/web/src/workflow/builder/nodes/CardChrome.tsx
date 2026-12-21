/*
 * The builder node card chrome (card E2, the original's card): a
 * content-sized card (declared 240px) with 12px padding, radius 8, the
 * node colour's tinted background, the colour at 50% as border (full when
 * selected, red when the tool is unavailable), the 40×40 radius-15 icon
 * badge holding a white icon, a 13.6px title and a small subtitle. Handles
 * arrive as children; the badges (missing inputs, run status) render from
 * the passed counts.
 */
import type { ReactNode } from 'react'

import type { NodeRunState } from '../contracts.js'
import { BORDER_ALPHA, TINT_ALPHA } from '../nodeColor.js'
import { MissingInputsBadge, RunStatusBadge } from './NodeBadges.js'
import { useCanvasEnv } from './context.js'

export interface CardChromeProps {
  nodeId: string
  kind: string
  colour: string
  selected: boolean
  height: number
  icon: ReactNode
  title: string
  subtitle?: string | undefined
  missingCount: number
  runState?: NodeRunState | undefined
  /** Red border: a tool node whose tool is not in the catalog. */
  unavailable?: boolean | undefined
  children?: ReactNode
}

export function CardChrome({
  nodeId,
  kind,
  colour,
  selected,
  height,
  icon,
  title,
  subtitle,
  missingCount,
  runState,
  unavailable = false,
  children,
}: CardChromeProps): ReactNode {
  const { highlightedIds } = useCanvasEnv()
  const highlighted = highlightedIds.has(nodeId)
  const borderColor = unavailable ? 'var(--danger)' : selected ? colour : `${colour}${BORDER_ALPHA}`
  return (
    <div
      data-part="builder-node-card"
      data-node-id={nodeId}
      data-kind={kind}
      data-selected={selected ? 'true' : 'false'}
      data-highlighted={highlighted ? 'true' : 'false'}
      className="relative flex items-center gap-3 px-3 py-[9px]"
      style={{
        width: 240,
        height,
        background: `${colour}${TINT_ALPHA}`,
        border: `1px solid ${borderColor}`,
        borderRadius: 8,
        // The AI-edit ring (R30) fades in and out around the card.
        boxShadow: highlighted
          ? `0 0 0 3px color-mix(in srgb, ${colour} 55%, transparent), var(--shadow-sm)`
          : 'var(--shadow-sm)',
        transition: 'box-shadow 240ms ease-out',
      }}
    >
      {missingCount > 0 ? <MissingInputsBadge count={missingCount} /> : null}
      {runState !== undefined ? <RunStatusBadge state={runState} /> : null}
      <span
        aria-hidden
        className="grid shrink-0 place-items-center text-white"
        style={{ width: 40, height: 40, borderRadius: 15, background: colour }}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span data-part="builder-node-title" className="block truncate text-[13.6px] font-semibold leading-[1.3] text-[color:var(--text)]">
          {title}
        </span>
        {subtitle !== undefined && subtitle !== '' ? (
          <span data-part="builder-node-subtitle" className="mt-0.5 line-clamp-2 block text-[length:var(--fs-12)] leading-[1.3] text-[color:var(--text-2)]">
            {subtitle}
          </span>
        ) : null}
      </span>
      {children}
    </div>
  )
}
