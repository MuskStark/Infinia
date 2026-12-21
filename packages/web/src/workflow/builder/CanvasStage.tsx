/*
 * The builder canvas (card E2, ui-workflow R16/R17): ReactFlow over the W3
 * adapter projection, min zoom 0.5 / max 1.5, dotted background, the
 * controls bottom-left with the background-dots toggle, the mini map
 * bottom-right, the action bar top-left. Every interaction writes back into
 * the editor document as one history step: drag end → moveNode, connect →
 * canConnect (refusal toast) then addEdge with the handle's port, an edge's
 * hover delete → removeEdge, double-click a note → inline edit, a drop of
 * NODE_MIME → add at the drop point. Delete/duplicate shortcuts live on the
 * builder root (WorkflowBuilder.tsx).
 */
import {
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type DefaultEdgeOptions,
  type EdgeChange,
  type FitViewOptions,
  type NodeChange,
  type OnSelectionChangeFunc,
  type ProOptions,
} from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  graphToCanvas,
  handleToPort,
  type CanvasEdge,
  type CanvasNode,
  type CanvasValidationIssue,
} from '../canvas/adapter.js'
import type { EditorDocumentData } from '../canvas/document.js'
import { addEdge, canConnect, moveNode, removeEdge, updateNode, type NodeKind, type OperationError } from '../canvas/operations.js'
import type { AddableKind, CatalogTool, NodeRunState } from './contracts.js'
import { NODE_MIME } from './contracts.js'
import { CanvasActionBar } from './CanvasActionBar.js'
import { CanvasEnvProvider, type CanvasEnv } from './nodes/context.js'
import { builderEdgeTypes, builderNodeTypes } from './nodes/WorkflowNode.js'
import { syncCanvasNodes } from './liveNodes.js'
import type { RefusalAction } from './refusals.js'

/** What of the canvas the shell mirrors (the panels follow the selection). */
export interface CanvasSelection {
  nodeIds: string[]
  edgeIndexes: number[]
}

/** Imperative control the shell may drive (focus, add-at-point, fit). */
export interface CanvasControl {
  fitView(): void
  /** Selects the node and centers the viewport on it. */
  focusNode(id: string): void
  /** Selects the node without moving the viewport. */
  selectNode(id: string): void
  /** Pane point of a client point (the drop position math). */
  screenToFlow(point: { x: number; y: number }): { x: number; y: number }
}

export interface CanvasStageProps {
  doc: EditorDocumentData
  validationErrors: readonly CanvasValidationIssue[]
  catalog: readonly CatalogTool[]
  runStates: ReadonlyMap<string, NodeRunState>
  /** The nodes the last AI edit touched (the accent ring, R30). */
  highlightedIds: ReadonlySet<string>
  canUndo: boolean
  canRedo: boolean
  needInput: number
  parallelRoots: number
  onSelectionChange(selection: CanvasSelection): void
  /** A node was clicked: select it and open its panel. */
  onNodeOpen(id: string, kind: NodeKind): void
  /** The empty canvas was clicked: clear selection, close node panels. */
  onPaneClick(): void
  onCommit(next: EditorDocumentData): void
  /** A refused interaction toasts its localized reason. */
  refuse(code: OperationError, action: RefusalAction): void
  onDropItem(addable: AddableKind, position: { x: number; y: number }): void
  onOpenPalette(): void
  onAddNote(): void
  onUndo(): void
  onRedo(): void
  onReady(control: CanvasControl): void
}

const FIT_VIEW_OPTIONS: FitViewOptions = { padding: 0.2, maxZoom: 1 }
const DEFAULT_EDGE_OPTIONS: DefaultEdgeOptions = { type: 'workflow' }
const PRO_OPTIONS: ProOptions = { hideAttribution: true }

const TOGGLE_CLASS =
  'absolute bottom-[64px] left-3 z-10 grid h-7 w-7 cursor-pointer place-items-center rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] text-[color:var(--text-2)] shadow-[var(--shadow-sm)] hover:bg-[color:var(--bg-hover)]'

/** Is the dragged payload a palette item (`AddableKind`)? */
export function parseAddable(raw: string): AddableKind | null {
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value === 'string' && ['llm', 'condition', 'note'].includes(value)) {
      return value as AddableKind
    }
    if (typeof value === 'object' && value !== null && typeof (value as Record<string, unknown>).tool === 'string') {
      return { tool: (value as Record<string, unknown>).tool as string }
    }
    return null
  } catch {
    return null
  }
}

export function CanvasStage(props: CanvasStageProps): ReactNode {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  )
}

function CanvasInner({
  doc,
  validationErrors,
  catalog,
  runStates,
  highlightedIds,
  canUndo,
  canRedo,
  needInput,
  parallelRoots,
  onSelectionChange,
  onNodeOpen,
  onPaneClick,
  onCommit,
  refuse,
  onDropItem,
  onOpenPalette,
  onAddNote,
  onUndo,
  onRedo,
  onReady,
}: CanvasStageProps): ReactNode {
  const { t } = useTranslation()
  const reactFlow = useReactFlow<CanvasNode, CanvasEdge>()
  const [dots, setDots] = useState(true)
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)

  const derived = useMemo(
    () => graphToCanvas(doc.graph, validationErrors),
    [doc.graph, validationErrors],
  )
  // The stage keeps the live node/edge state (drag positions) and the node
  // selection as its own state — so a programmatic selection made in the
  // same batch as a document change (add node → select it) lands on the new
  // projection, and a document change never clears a live selection.
  const [selectedNodeIds, setSelectedNodeIds] = useState<ReadonlySet<string>>(new Set())
  const [nodes, setNodes] = useState<CanvasNode[]>(derived.nodes)
  const [edges, setEdges] = useState<CanvasEdge[]>(derived.edges)

  // The rebuild keeps each live node's position, selection and measured size
  // (`liveNodes.ts` — dropping `measured` here once left every node unmeasured
  // and 「适应视图」 dead on the real app).
  useEffect(() => {
    setNodes((current) => syncCanvasNodes(derived.nodes, current, selectedNodeIds))
    setEdges((current) => {
      const selectedIds = new Set(current.filter((edge) => edge.selected === true).map((edge) => edge.id))
      return derived.edges.map((edge) => ({ ...edge, selected: selectedIds.has(edge.id) }))
    })
  }, [derived, selectedNodeIds])

  const docRef = useRef(doc)
  docRef.current = doc

  // All handlers read their freshest closure through refs and are handed to
  // ReactFlow as stable identities: the store updater re-runs on any tracked
  // prop identity change, so inline closures here would loop the canvas.
  const refuseRef = useRef(refuse)
  refuseRef.current = refuse
  const connectRef = useRef<(connection: Connection) => void>(() => {})
  connectRef.current = (connection): void => {
    const source = connection.source
    const target = connection.target
    if (source === null || target === null) return
    const fromPort = handleToPort(connection.sourceHandle)
    const current = docRef.current
    const error = canConnect(current, source, fromPort, target)
    if (error !== null) {
      refuseRef.current(error, 'connect')
      return
    }
    onCommit(addEdge(current, source, fromPort, target).doc)
  }
  const onConnectStable = useCallback((connection: Connection): void => {
    connectRef.current(connection)
  }, [])

  const selectionTargetRef = useRef(onSelectionChange)
  selectionTargetRef.current = onSelectionChange
  const selectIds = useCallback((ids: readonly string[]): void => {
    setSelectedNodeIds(new Set(ids))
    selectionTargetRef.current({ nodeIds: [...ids], edgeIndexes: [] })
  }, [])

  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const control = useMemo<CanvasControl>(
    () => ({
      fitView: () => {
        void reactFlow.fitView({ ...FIT_VIEW_OPTIONS, duration: 200 })
      },
      focusNode: (id) => {
        const node = reactFlow.getNode(id)
        if (node !== undefined) {
          void reactFlow.setCenter(node.position.x + 120, node.position.y + 40, { zoom: 1, duration: 200 })
        }
        selectIds([id])
      },
      selectNode: (id) => {
        selectIds([id])
      },
      screenToFlow: (point) => reactFlow.screenToFlowPosition(point),
    }),
    [reactFlow, selectIds],
  )
  useEffect(() => {
    onReadyRef.current(control)
  }, [control])

  const onNodesChange = useCallback((changes: NodeChange<CanvasNode>[]): void => {
    // Mirror ReactFlow's own selection changes into the stage's selection
    // state (clicks and box selections); position/dimension changes skip it.
    if (changes.some((change) => change.type === 'select')) {
      setSelectedNodeIds((current) => {
        const next = new Set(current)
        for (const change of changes) {
          if (change.type !== 'select') continue
          if (change.selected) next.add(change.id)
          else next.delete(change.id)
        }
        return next
      })
    }
    setNodes((current) => applyNodeChanges(changes, current))
  }, [])
  const onEdgesChange = useCallback((changes: EdgeChange<CanvasEdge>[]): void => {
    setEdges((current) => applyEdgeChanges(changes, current))
  }, [])

  const onSelectionChangeInner = useCallback<OnSelectionChangeFunc<CanvasNode, CanvasEdge>>((selection) => {
    const nodeIds = selection.nodes.map((node) => node.id)
    const edgeIndexes = selection.edges.flatMap((edge) => {
      const index = edge.data?.index
      return typeof index === 'number' ? [index] : []
    })
    selectionTargetRef.current({ nodeIds, edgeIndexes })
  }, [])

  // Drag end writes every dragged node's position back as ONE history step.
  const dragStopTargetRef = useRef(onCommit)
  dragStopTargetRef.current = onCommit
  const onNodeDragStop = useCallback((_event: unknown, _node: CanvasNode, draggedNodes: CanvasNode[]): void => {
    let next = docRef.current
    for (const dragged of draggedNodes) {
      next = moveNode(next, dragged.id, { x: Math.round(dragged.position.x), y: Math.round(dragged.position.y) }).doc
    }
    if (next !== docRef.current) dragStopTargetRef.current(next)
  }, [])

  const nodeClickRef = useRef(onNodeOpen)
  nodeClickRef.current = onNodeOpen
  const onNodeClick = useCallback((_event: unknown, node: CanvasNode): void => {
    nodeClickRef.current(node.id, node.data.node.type)
  }, [])
  const paneClickRef = useRef(onPaneClick)
  paneClickRef.current = onPaneClick
  const onPaneClickStable = useCallback((): void => {
    paneClickRef.current()
  }, [])

  // Double-click a note → inline text edit.
  const onNodeDoubleClick = useCallback((_event: unknown, node: CanvasNode): void => {
    if (node.data.node.type === 'note') setEditingNoteId(node.id)
  }, [])

  // Palette drop → add the node centred at the drop point (−90, −36).
  const dropTargetRef = useRef(onDropItem)
  dropTargetRef.current = onDropItem
  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const raw = event.dataTransfer.getData(NODE_MIME)
    if (raw === '') return
    const addable = parseAddable(raw)
    if (addable === null) return
    const point = reactFlow.screenToFlowPosition({ x: event.clientX - 90, y: event.clientY - 36 })
    dropTargetRef.current(addable, { x: Math.round(point.x), y: Math.round(point.y) })
  }
  const onDragOver = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }

  const commitRef = useRef(onCommit)
  commitRef.current = onCommit
  const env = useMemo<CanvasEnv>(
    () => ({
      catalog,
      runStates,
      highlightedIds,
      editingNoteId,
      onCommitNote: (id, text) => {
        commitRef.current(updateNode(docRef.current, id, { text }).doc)
        setEditingNoteId(null)
      },
      onDeleteEdge: (index) => {
        const result = removeEdge(docRef.current, index)
        if (result.error === undefined) commitRef.current(result.doc)
      },
    }),
    [catalog, runStates, highlightedIds, editingNoteId],
  )

  return (
    <CanvasEnvProvider value={env}>
      <div
        className="relative h-full w-full"
        data-part="builder-canvas"
        aria-label={t('app.workflow.builder.canvas.aria')}
        onDrop={onDrop}
        onDragOver={onDragOver}
      >
        <ReactFlow<CanvasNode, CanvasEdge>
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnectStable}
          onNodeDragStop={onNodeDragStop}
          onNodeClick={onNodeClick}
          onNodeDoubleClick={onNodeDoubleClick}
          onPaneClick={onPaneClickStable}
          onSelectionChange={onSelectionChangeInner}
          nodeTypes={builderNodeTypes}
          edgeTypes={builderEdgeTypes}
          defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
          minZoom={0.5}
          maxZoom={1.5}
          fitView
          fitViewOptions={FIT_VIEW_OPTIONS}
          panOnDrag
          selectionOnDrag
          deleteKeyCode={null}
          proOptions={PRO_OPTIONS}
        >
          {dots ? <Background variant={BackgroundVariant.Dots} gap={18} size={1} /> : null}
          <Controls position="bottom-left" showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            aria-label={t('app.workflow.builder.minimap.aria')}
            className="!bottom-3 !right-3"
          />
        </ReactFlow>
        <button
          type="button"
          data-part="builder-dots-toggle"
          aria-pressed={dots}
          aria-label={t('app.workflow.builder.dots')}
          title={t('app.workflow.builder.dots')}
          onClick={() => {
            setDots((current) => !current)
          }}
          className={TOGGLE_CLASS}
        >
          <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
            {Array.from({ length: 9 }, (_, at) => {
              const x = 4 + (at % 3) * 4
              const y = 4 + Math.floor(at / 3) * 4
              return <circle key={at} cx={x} cy={y} r="1" fill="currentColor" />
            })}
          </svg>
        </button>
        <CanvasActionBar
          canUndo={canUndo}
          canRedo={canRedo}
          needInput={needInput}
          parallelRoots={parallelRoots}
          onAddNode={onOpenPalette}
          onUndo={onUndo}
          onRedo={onRedo}
          onAddNote={onAddNote}
          onFitView={() => {
            void reactFlow.fitView({ ...FIT_VIEW_OPTIONS, duration: 200 })
          }}
        />
      </div>
    </CanvasEnvProvider>
  )
}
