import type { Messages } from '../../i18n/index.js'

/*
 * The data of the first screen's illustrated workflow run (specs/website
 * R49): six nodes in run order, the four edges the run has already walked,
 * the one dashed edge still pending at the paused node, the two branch
 * labels, the note card — in both layouts the canvas ships in. The wide
 * sheet uses the 1440x836 system (horizontal shares of the stage width,
 * vertical pixels); the compact window below 1180px uses the 740x700 system
 * scaled as a whole. Positions are the spec's numbers, nothing else.
 */

/** The layout the canvas renders at the current viewport (R49's breakpoint). */
export const SHEET_MIN_WIDTH_QUERY = '(min-width: 1180px)'

/** The wide sheet stage (R49): the viewBox of the edges and the % basis. */
export const SHEET_STAGE = { width: 1440, height: 836 } as const

/** The compact framed stage (R49), rendered at scale 0.88. */
export const COMPACT_STAGE = { width: 740, height: 700 } as const

export type CanvasNodeId = 'run' | 'read' | 'draft' | 'cond' | 'warn' | 'write'

/** `paused` waits for approval, `queued` has not started; the rest are done. */
export type CanvasNodeState = 'idle' | 'paused' | 'queued'

export interface CanvasNodeDatum {
  id: CanvasNodeId
  state: CanvasNodeState
  titleKey: keyof Messages
  statusKey: keyof Messages
  /** Top-left corner on the 1440x836 sheet (x in stage units, y in px). */
  sheet: { x: number; y: number }
  /** Top-left corner on the 740x700 compact stage (both in px). */
  compact: { x: number; y: number }
}

/** The six nodes in run order (R49): run, read, draft, cond, warn, write. */
export const CANVAS_NODES: CanvasNodeDatum[] = [
  {
    id: 'run',
    state: 'idle',
    titleKey: 'canvas.node.run.title',
    statusKey: 'canvas.node.run.status',
    sheet: { x: 120, y: 690 },
    compact: { x: 12, y: 396 },
  },
  {
    id: 'read',
    state: 'idle',
    titleKey: 'canvas.node.read.title',
    statusKey: 'canvas.node.read.status',
    sheet: { x: 400, y: 610 },
    compact: { x: 192, y: 312 },
  },
  {
    id: 'draft',
    state: 'idle',
    titleKey: 'canvas.node.draft.title',
    statusKey: 'canvas.node.draft.status',
    sheet: { x: 680, y: 520 },
    compact: { x: 380, y: 260 },
  },
  {
    id: 'cond',
    state: 'idle',
    titleKey: 'canvas.node.cond.title',
    statusKey: 'canvas.node.cond.status',
    sheet: { x: 960, y: 450 },
    compact: { x: 560, y: 296 },
  },
  {
    id: 'warn',
    state: 'paused',
    titleKey: 'canvas.node.warn.title',
    statusKey: 'canvas.node.warn.status',
    sheet: { x: 1180, y: 310 },
    compact: { x: 546, y: 88 },
  },
  {
    id: 'write',
    state: 'queued',
    titleKey: 'canvas.node.write.title',
    statusKey: 'canvas.node.write.status',
    sheet: { x: 1180, y: 590 },
    compact: { x: 494, y: 470 },
  },
]

export type CanvasEdgeKind = 'walked' | 'pending'

export interface CanvasEdgeDatum {
  kind: CanvasEdgeKind
  /** The SVG path of the edge in its stage's coordinate system. */
  d: string
}

/** The branch the run took: honey solid up to the paused node (R49). */
export const SHEET_EDGES: CanvasEdgeDatum[] = [
  { kind: 'walked', d: 'M306,718 C360,718 360,638 400,638' },
  { kind: 'walked', d: 'M586,638 C640,638 640,548 680,548' },
  { kind: 'walked', d: 'M866,548 C920,548 920,478 960,478' },
  { kind: 'walked', d: 'M1050,450 C1060,390 1100,338 1180,338' },
  { kind: 'pending', d: 'M1050,506 C1060,570 1100,618 1180,618' },
]

/** The same run on the compact stage (R49). */
export const COMPACT_EDGES: CanvasEdgeDatum[] = [
  { kind: 'walked', d: 'M176,424 C186,424 182,340 192,340' },
  { kind: 'walked', d: 'M352,340 C360,340 360,288 380,288' },
  { kind: 'walked', d: 'M540,288 C548,288 548,324 560,324' },
  { kind: 'walked', d: 'M648,296 C648,236 634,204 634,144' },
  { kind: 'pending', d: 'M648,352 C648,420 582,410 582,470' },
]

export interface CanvasEdgeLabelDatum {
  kind: CanvasEdgeKind
  /** Centre of the label, in the same units as the stage's nodes. */
  x: number
  /** Centre of the label in px from the stage top. */
  y: number
}

/** 匹配 on the walked branch, 不匹配 on the pending one (R49), mid-edge. */
export const SHEET_EDGE_LABELS: CanvasEdgeLabelDatum[] = [
  { kind: 'walked', x: 1112, y: 384 },
  { kind: 'pending', x: 1104, y: 566 },
]

export const COMPACT_EDGE_LABELS: CanvasEdgeLabelDatum[] = [
  { kind: 'walked', x: 672, y: 222 },
  { kind: 'pending', x: 652, y: 416 },
]

export interface CanvasNoteDatum {
  /** Left edge, in the same units as the stage's nodes. */
  x: number
  /** Top edge in px from the stage top. */
  y: number
}

/** The note card (R49): 248px wide in both layouts. */
export const SHEET_NOTE: CanvasNoteDatum = { x: 900, y: 120 }
export const COMPACT_NOTE: CanvasNoteDatum = { x: 300, y: 36 }
