/*
 * The builder's workflow edge (card E2, the original's edges): a bezier path
 * stroked with a gradient from the source card's colour to the target's, 2px
 * at 75% opacity (3px when selected), an arrowhead in the target colour,
 * dashed on an implicit `onFailure:{goto}` edge, an always-visible pill
 * label ("Matches" / "Does not match") above the midpoint of a condition's
 * branch edges, and a small delete button at the midpoint on hover.
 */
import { BaseEdge, EdgeLabelRenderer, getBezierPath, useStore, type EdgeProps } from '@xyflow/react'
import type { WorkflowGraphNode } from '@infinia/v2-protocol'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ELSE_HANDLE, THEN_HANDLE, type CanvasEdge } from '../canvas/adapter.js'
import { useCanvasEnv } from './nodes/context.js'
import { CrossIcon } from './nodes/icons.js'
import { nodeColorOf } from './nodeColor.js'

/** A canvas node's data projection (`adapter.ts`); read through the store. */
function useNodeData(nodeId: string): WorkflowGraphNode | undefined {
  return useStore((state) => {
    const data = state.nodeLookup.get(nodeId)?.data as { node?: WorkflowGraphNode } | undefined
    return data?.node
  })
}

export function GradientEdge(props: EdgeProps<CanvasEdge>): ReactNode {
  const { t } = useTranslation()
  const env = useCanvasEnv()
  const { id, source, target, sourceHandleId, selected, data } = props
  const [hovered, setHovered] = useState(false)

  const sourceNode = useNodeData(source)
  const targetNode = useNodeData(target)
  const sourceColour = sourceNode !== undefined ? nodeColorOf(sourceNode, env.catalog) : 'var(--text-3)'
  const targetColour = targetNode !== undefined ? nodeColorOf(targetNode, env.catalog) : 'var(--text-3)'

  const [path, labelX, labelY] = getBezierPath(props)

  const failure = data?.kind === 'failure'
  const gradientId = `edge-gradient-${id}`
  const branch = sourceHandleId === THEN_HANDLE ? 'then' : sourceHandleId === ELSE_HANDLE ? 'else' : undefined
  const deleteIndex = typeof data?.index === 'number' ? data.index : null

  return (
    <>
      <defs>
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1={props.sourceX} y1={props.sourceY} x2={props.targetX} y2={props.targetY}>
          <stop offset="0" stopColor={sourceColour} />
          <stop offset="1" stopColor={targetColour} />
        </linearGradient>
        <marker id={`edge-marker-${id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={targetColour} />
        </marker>
      </defs>
      <BaseEdge
        id={id}
        path={path}
        style={{
          stroke: `url(#${gradientId})`,
          strokeWidth: selected === true ? 3 : 2,
          opacity: 0.75,
          ...(failure ? { strokeDasharray: '6 4' } : {}),
        }}
        markerEnd={`url(#edge-marker-${id})`}
      />
      {/* A fat transparent companion path is the hover detector. */}
      <path
        d={path}
        fill="none"
        strokeWidth={18}
        stroke="transparent"
        onPointerEnter={() => {
          setHovered(true)
        }}
        onPointerLeave={() => {
          setHovered(false)
        }}
      />
      <EdgeLabelRenderer>
        {branch !== undefined ? (
          <span
            data-part="builder-edge-label"
            data-branch={branch}
            className="absolute rounded-full border-[0.5px] border-[color:var(--border)] bg-[color:var(--bg)] px-1.5 text-[10px] leading-4 text-[color:var(--text-2)]"
            style={{ transform: `translate(-50%, -100%) translate(${labelX}px, ${labelY - 4}px)`, pointerEvents: 'none' }}
          >
            {t(branch === 'then' ? 'app.workflow.builder.edge.then' : 'app.workflow.builder.edge.else')}
          </span>
        ) : null}
        {deleteIndex !== null && (hovered || selected === true) ? (
          <button
            type="button"
            data-part="builder-edge-delete"
            aria-label={t('app.workflow.builder.edge.delete')}
            title={t('app.workflow.builder.edge.delete')}
            onPointerEnter={() => {
              setHovered(true)
            }}
            onClick={(event) => {
              event.stopPropagation()
              env.onDeleteEdge(deleteIndex)
            }}
            className="nodrag nopan absolute grid h-5 w-5 cursor-pointer place-items-center rounded-full border border-[color:var(--border-strong)] bg-[color:var(--bg)] text-[color:var(--text-2)] shadow-[var(--shadow-sm)] hover:text-[color:var(--danger)]"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            <CrossIcon size={9} />
          </button>
        ) : null}
      </EdgeLabelRenderer>
    </>
  )
}
