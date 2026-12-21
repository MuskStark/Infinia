/*
 * The builder card's connection dots (card E2): the handles render as 12px
 * dots coloured with the node colour — the input dot on the left edge, the
 * output dot(s) on the right.
 */
import { Handle, Position } from '@xyflow/react'
import type { CSSProperties, ReactNode } from 'react'

const DOT = 12

function dotStyle(colour: string, side: 'left' | 'right', top?: string): CSSProperties {
  return {
    width: DOT,
    height: DOT,
    border: 'none',
    background: colour,
    [side]: -DOT / 2,
    ...(top !== undefined ? { top } : {}),
  }
}

export interface DotHandleProps {
  id: string
  colour: string
  /** 'target' renders on the left edge, 'source' on the right. */
  kind: 'target' | 'source'
  /** Explicit `top` (px) for a condition's branch dots. */
  top?: string
}

export function DotHandle({ id, colour, kind, top }: DotHandleProps): ReactNode {
  return (
    <Handle
      type={kind}
      id={id}
      position={kind === 'source' ? Position.Right : Position.Left}
      style={dotStyle(colour, kind === 'source' ? 'right' : 'left', top)}
    />
  )
}
