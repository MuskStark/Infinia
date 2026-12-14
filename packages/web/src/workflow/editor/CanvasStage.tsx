/*
 * The canvas stage (card W4, ui-workflow R16/R17): ReactFlow over the W3
 * adapter projection. Zoom 25–200%, drag pan, drag box-select, fit view on
 * first open, the fit-view button and the mini map bottom-right. Every
 * interaction writes straight back into the editor document as one history
 * step: drag end → moveNode, connect → canConnect (refusal toast, E18) then
 * addEdge, double-click a note → inline edit. Delete of selected edges /
 * nodes and the ⌘/Ctrl shortcuts live on the editor root (WorkflowEditor.tsx)
 * so they cover the inspector too.
 */
import {
  applyEdgeChanges,
  applyNodeChanges,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react'
import {
  Background,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type DefaultEdgeOptions,
  type FitViewOptions,
  type OnSelectionChangeFunc,
  type ProOptions,
} from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  graphToCanvas,
  handleToPort,
  type CanvasEdge,
  type CanvasNode,
  type CanvasValidationIssue,
} from '../canvas/adapter.js'
import type { EditorDocumentData } from '../canvas/document.js'
import { addEdge, canConnect, moveNode } from '../canvas/operations.js'

import { EditorActionsProvider, useEditorActions } from './editorActions.js'
import { editorEdgeTypes, editorNodeTypes } from './nodes/WorkflowNode.js'

/** Imperative control the host (and through it the inspector) may drive. */
export interface CanvasControl {
  /** Runs the same pipeline a drop on a handle runs (E18 refusals). */
  connect(connection: Connection): void
  /** Selects the node and centers the viewport on it (R19 problem click). */
  centerNode(id: string): void
}

export interface CanvasStageProps {
  doc: EditorDocumentData
  validationErrors: CanvasValidationIssue[]
  /** Bumped (with the id) when the inspector asks to focus a node (E20). */
  focusRequest: { id: string; seq: number } | null
  onSelectionChange(selection: { nodeIds: string[]; edgeIndexes: number[] }): void
  onCommit(next: EditorDocumentData): void
  onReady(control: CanvasControl): void
}

const FIT_BUTTON_CLASS =
  'absolute bottom-3 left-3 z-10 grid h-7 w-7 cursor-pointer place-items-center rounded-[var(--r-sm)] ' +
  'border border-[color:var(--border-strong)] bg-[color:var(--bg)] text-[color:var(--text-2)] ' +
  'shadow-[var(--shadow-sm)] hover:bg-[color:var(--bg-hover)]'

// Stable identities: ReactFlow's store updater re-runs on any prop identity
// change, so inline object literals here would loop the canvas.
const DEFAULT_EDGE_OPTIONS: DefaultEdgeOptions = { type: 'workflow' }
const FIT_VIEW_OPTIONS: FitViewOptions = { padding: 0.2 }
const PRO_OPTIONS: ProOptions = { hideAttribution: true }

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
  focusRequest,
  onSelectionChange,
  onCommit,
  onReady,
}: CanvasStageProps): ReactNode {
  const { t } = useTranslation()
  const actions = useEditorActions()
  const reactFlow = useReactFlow<CanvasNode, CanvasEdge>()
  const lastFocusSeq = useRef(0)

  const derived = useMemo(
    () => graphToCanvas(doc.graph, validationErrors),
    [doc.graph, validationErrors],
  )
  // The stage keeps the live node/edge state (drag positions, selection
  // flags); a document change re-projects but carries the live selection over
  // so a commit never clears it.
  const [nodes, setNodes] = useState<CanvasNode[]>(derived.nodes)
  const [edges, setEdges] = useState<CanvasEdge[]>(derived.edges)

  useEffect(() => {
    setNodes((current) => {
      const selectedIds = new Set(current.filter((node) => node.selected === true).map((node) => node.id))
      return derived.nodes.map((node) => ({ ...node, selected: selectedIds.has(node.id) }))
    })
    setEdges((current) => {
      const selectedIds = new Set(current.filter((edge) => edge.selected === true).map((edge) => edge.id))
      return derived.edges.map((edge) => ({ ...edge, selected: selectedIds.has(edge.id) }))
    })
  }, [derived])

  const docRef = useRef(doc)
  docRef.current = doc

  // All handlers read their freshest closure through refs and are handed to
  // ReactFlow as stable identities: the store updater re-runs on any tracked
  // prop identity change, so inline closures here would loop the canvas.
  const handleConnect = (connection: Connection): void => {
    const source = connection.source
    const target = connection.target
    if (source === null || target === null) return
    const fromPort = handleToPort(connection.sourceHandle)
    const current = docRef.current
    const error = canConnect(current, source, fromPort, target)
    if (error !== null) {
      actions.refuse(error, 'connect')
      return
    }
    onCommit(addEdge(current, source, fromPort, target).doc)
  }
  const connectRef = useRef(handleConnect)
  connectRef.current = handleConnect

  const centerNode = (id: string): void => {
    const node = reactFlow.getNode(id)
    if (node === undefined) return
    void reactFlow.setCenter(node.position.x + 120, node.position.y + 40, { zoom: 1, duration: 200 })
    setNodes((current) => current.map((entry) => ({ ...entry, selected: entry.id === id })))
  }
  const centerRef = useRef(centerNode)
  centerRef.current = centerNode

  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const control = useMemo<CanvasControl>(
    () => ({
      connect: (connection) => {
        connectRef.current(connection)
      },
      centerNode: (id) => {
        centerRef.current(id)
      },
    }),
    [],
  )
  useEffect(() => {
    onReadyRef.current(control)
  }, [control])

  const onNodesChange = useCallback((changes: NodeChange<CanvasNode>[]): void => {
    setNodes((current) => applyNodeChanges(changes, current))
  }, [])
  const onEdgesChange = useCallback((changes: EdgeChange<CanvasEdge>[]): void => {
    setEdges((current) => applyEdgeChanges(changes, current))
  }, [])

  const selectionTargetRef = useRef(onSelectionChange)
  selectionTargetRef.current = onSelectionChange
  const onSelectionChangeInner = useCallback<OnSelectionChangeFunc<CanvasNode, CanvasEdge>>((selection) => {
    const nodeIds = selection.nodes.map((node) => node.id)
    const edgeIndexes = selection.edges.flatMap((edge) => {
      const index = edge.data?.index
      return typeof index === 'number' ? [index] : []
    })
    selectionTargetRef.current({ nodeIds, edgeIndexes })
  }, [])

  // Drag end writes every dragged node's position back as ONE history step
  // (R20: 一次拖动结束; chained moveNode calls, one replace).
  const dragStopTargetRef = useRef(onCommit)
  dragStopTargetRef.current = onCommit
  const onNodeDragStop = useCallback((_event: unknown, _node: CanvasNode, draggedNodes: CanvasNode[]): void => {
    let next = docRef.current
    for (const dragged of draggedNodes) {
      next = moveNode(next, dragged.id, { x: Math.round(dragged.position.x), y: Math.round(dragged.position.y) }).doc
    }
    if (next !== docRef.current) dragStopTargetRef.current(next)
  }, [])

  const doubleClickTargetRef = useRef(actions.setEditingNoteId)
  doubleClickTargetRef.current = actions.setEditingNoteId
  const onNodeDoubleClick = useCallback((_event: unknown, node: CanvasNode): void => {
    if (node.data.node.type === 'note') doubleClickTargetRef.current(node.id)
  }, [])

  const onConnectStable = useCallback((connection: Connection): void => {
    connectRef.current(connection)
  }, [])

  // R19/E20: the inspector's problem click asks the stage to center the node.
  useEffect(() => {
    if (focusRequest === null || focusRequest.seq === lastFocusSeq.current) return
    lastFocusSeq.current = focusRequest.seq
    centerRef.current(focusRequest.id)
  }, [focusRequest])

  return (
    <EditorActionsProvider value={actions}>
      <div className="relative h-full w-full" data-part="editor-canvas">
        <ReactFlow<CanvasNode, CanvasEdge>
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnectStable}
          onNodeDragStop={onNodeDragStop}
          onNodeDoubleClick={onNodeDoubleClick}
          onSelectionChange={onSelectionChangeInner}
          nodeTypes={editorNodeTypes}
          edgeTypes={editorEdgeTypes}
          defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
          minZoom={0.25}
          maxZoom={2}
          fitView
          fitViewOptions={FIT_VIEW_OPTIONS}
          panOnDrag
          selectionOnDrag
          deleteKeyCode={null}
          proOptions={PRO_OPTIONS}
          aria-label={t('app.workflow.editor.canvas.aria')}
        >
          <Background />
          <MiniMap
            pannable
            zoomable
            aria-label={t('app.workflow.editor.minimap.aria')}
            className="!bottom-3 !right-3"
          />
        </ReactFlow>
        <FitViewButton />
      </div>
    </EditorActionsProvider>
  )
}

/** The `<Controls>`-equivalent (card): one fit-view button, bottom-left. */
function FitViewButton(): ReactNode {
  const { t } = useTranslation()
  const reactFlow = useReactFlow<CanvasNode, CanvasEdge>()
  return (
    <button
      type="button"
      data-part="editor-fit-view"
      aria-label={t('app.workflow.editor.fitView')}
      title={t('app.workflow.editor.fitView')}
      onClick={() => {
        void reactFlow.fitView({ ...FIT_VIEW_OPTIONS, duration: 200 })
      }}
      className={FIT_BUTTON_CLASS}
    >
      <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4">
        <path
          d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    </button>
  )
}
