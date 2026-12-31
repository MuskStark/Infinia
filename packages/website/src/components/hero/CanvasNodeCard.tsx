import {
  Check,
  CircleAlert,
  CirclePlay,
  Clock,
  File,
  Link,
  Save,
  type LucideIcon,
} from 'lucide-react'
import type { CSSProperties } from 'react'

import { useI18n } from '../../i18n/index.js'
import { CANVAS_NODES, type CanvasNodeId } from './canvas.js'

/*
 * One node of the illustrated runs (specs/website R49, R51): the shared
 * markup of the first screen's canvas and the flows band's branch drawing —
 * icon column, name, status line, and the ports the edges start and end
 * under. Node ids look the copy and the state up in `CANVAS_NODES`, so both
 * illustrations say exactly what the copy says. Positioned absolutely:
 * `left` inline (a share of the stage width on the wide stages), or omitted
 * when a stylesheet class positions the node (the branch's right column,
 * which moves at R51's 520px breakpoint).
 */

/** The icon of each node, after the reference mock (specs/website R49). */
const NODE_ICONS: Record<CanvasNodeId, LucideIcon> = {
  run: CirclePlay,
  read: Link,
  draft: Save,
  cond: Clock,
  warn: CircleAlert,
  write: File,
}

export interface CanvasNodeCardProps {
  id: CanvasNodeId
  /** Inline `left`; omit when a stylesheet class positions the node. */
  left?: string
  /** `top` in px from the stage top. */
  top: string
  className?: string
}

export function CanvasNodeCard({ id, left, top, className }: CanvasNodeCardProps) {
  const { t } = useI18n()
  const node = CANVAS_NODES.find((candidate) => candidate.id === id)
  if (node === undefined) throw new Error(`unknown canvas node ${id}`)
  const Icon = NODE_ICONS[node.id]
  const variant =
    node.state === 'paused' ? ' canvas-node-paused' : node.state === 'queued' ? ' canvas-node-queued' : ''
  const style: CSSProperties = { top }
  if (left !== undefined) style.left = left
  return (
    <div
      data-node={node.id}
      data-state={node.state === 'idle' ? undefined : node.state}
      className={`canvas-node${variant}${className === undefined ? '' : ` ${className}`}`}
      style={style}
    >
      {/* The condition node also shows its top and bottom ports (R49). */}
      {node.id === 'cond' && (
        <>
          <span aria-hidden className="canvas-port canvas-port-top" />
          <span aria-hidden className="canvas-port canvas-port-bottom" />
        </>
      )}
      <span aria-hidden className="canvas-node-icon">
        <Icon size={13} aria-hidden />
      </span>
      <span className="canvas-node-title">{t(node.titleKey)}</span>
      <span className="canvas-node-status">
        {node.state === 'paused' ? (
          <span aria-hidden className="canvas-pause-dot" />
        ) : (
          <Check size={12} aria-hidden className="canvas-node-tick" />
        )}
        {t(node.statusKey)}
      </span>
    </div>
  )
}
