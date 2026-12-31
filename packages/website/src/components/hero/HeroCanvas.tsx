import { ChevronDown, Send, Sparkles } from 'lucide-react'

import { useI18n } from '../../i18n/index.js'
import { useMediaQuery } from '../../lib/mediaQuery.js'
import {
  CANVAS_NODES,
  COMPACT_EDGE_LABELS,
  COMPACT_EDGES,
  COMPACT_NOTE,
  COMPACT_STAGE,
  SHEET_EDGE_LABELS,
  SHEET_EDGES,
  SHEET_MIN_WIDTH_QUERY,
  SHEET_NOTE,
  SHEET_STAGE,
  type CanvasEdgeDatum,
  type CanvasEdgeLabelDatum,
  type CanvasNodeId,
  type CanvasNoteDatum,
} from './canvas.js'
import { CanvasNodeCard } from './CanvasNodeCard.js'

/*
 * The first screen's illustrated workflow run (specs/website R49): a
 * `role="img"` canvas whose whole content is aria-hidden — six nodes on the
 * 1440x836 sheet at 1180px and up, the same run as a framed window on the
 * 740x700 stage scaled 0.88 below. It is an illustration, not an interface:
 * no control inside, every string from the i18n tables, and the honey of
 * --path only on the walked edges and the paused node (E36). Only the layout
 * the viewport matches is rendered, so the accessibility tree sees exactly
 * one canvas. The node markup itself lives in CanvasNodeCard, shared with
 * the flows band's branch drawing (R51).
 */

type CanvasLayout = 'sheet' | 'compact'

/** A stage x as a CSS left: a share of the stage width on the sheet, px on the compact stage. */
function leftOf(layout: CanvasLayout, x: number, stageWidth: number): string {
  return layout === 'sheet' ? `${(x / stageWidth) * 100}%` : `${x}px`
}

function CanvasNode({ id, layout }: { id: CanvasNodeId; layout: CanvasLayout }) {
  const node = CANVAS_NODES.find((candidate) => candidate.id === id)
  if (node === undefined) throw new Error(`unknown canvas node ${id}`)
  const stageWidth = layout === 'sheet' ? SHEET_STAGE.width : COMPACT_STAGE.width
  const at = layout === 'sheet' ? node.sheet : node.compact
  return <CanvasNodeCard id={id} left={leftOf(layout, at.x, stageWidth)} top={`${at.y}px`} />
}

function CanvasEdges({ layout }: { layout: CanvasLayout }) {
  const edges: CanvasEdgeDatum[] = layout === 'sheet' ? SHEET_EDGES : COMPACT_EDGES
  const stage = layout === 'sheet' ? SHEET_STAGE : COMPACT_STAGE
  return (
    <svg
      className="canvas-edges"
      viewBox={`0 0 ${stage.width} ${stage.height}`}
      preserveAspectRatio="none"
      aria-hidden
      focusable="false"
    >
      {edges.map((edge) => (
        <path key={edge.d} data-edge={edge.kind} className={`canvas-edge-${edge.kind}`} d={edge.d} />
      ))}
    </svg>
  )
}

function CanvasEdgeLabels({ layout }: { layout: CanvasLayout }) {
  const { t } = useI18n()
  const stageWidth = layout === 'sheet' ? SHEET_STAGE.width : COMPACT_STAGE.width
  const labels: CanvasEdgeLabelDatum[] = layout === 'sheet' ? SHEET_EDGE_LABELS : COMPACT_EDGE_LABELS
  return (
    <>
      {labels.map((label) => (
        <span
          key={label.kind}
          className="canvas-edge-label"
          style={{ left: leftOf(layout, label.x, stageWidth), top: `${label.y}px` }}
        >
          {t(label.kind === 'walked' ? 'canvas.label.match' : 'canvas.label.nomatch')}
        </span>
      ))}
    </>
  )
}

function CanvasNote({ layout }: { layout: CanvasLayout }) {
  const { t } = useI18n()
  const stageWidth = layout === 'sheet' ? SHEET_STAGE.width : COMPACT_STAGE.width
  const at: CanvasNoteDatum = layout === 'sheet' ? SHEET_NOTE : COMPACT_NOTE
  return (
    <div className="canvas-note" style={{ left: leftOf(layout, at.x, stageWidth), top: `${at.y}px` }}>
      <b>{t('canvas.note.title')}</b>
      {t('canvas.note.body')}
    </div>
  )
}

/** The copilot bar at the bottom centre: an illustration of one, no control. */
function CopilotBar() {
  const { t } = useI18n()
  return (
    <div className="canvas-copilot">
      <span className="canvas-copilot-model font-mono">
        <Sparkles size={12} aria-hidden />
        {t('canvas.copilot.model')}
        <ChevronDown size={12} aria-hidden />
      </span>
      <span className="canvas-copilot-placeholder">{t('canvas.copilot.placeholder')}</span>
      <span aria-hidden className="canvas-copilot-send">
        <Send size={14} aria-hidden />
      </span>
    </div>
  )
}

/** The run on the 1440x836 sheet (R49). */
function SheetStage() {
  return (
    <div data-layout="sheet" className="hero-stage">
      <CanvasEdges layout="sheet" />
      <CanvasEdgeLabels layout="sheet" />
      <CanvasNote layout="sheet" />
      {CANVAS_NODES.map((node) => (
        <CanvasNode key={node.id} id={node.id} layout="sheet" />
      ))}
      <CopilotBar />
    </div>
  )
}

/** The same run framed as a window on the 740x700 stage (R49, below 1180px). */
function CompactWindow() {
  const { t } = useI18n()
  return (
    <div data-layout="window" className="hero-compact">
      <div className="site-container">
        <div className="canvas-window">
          <div className="canvas-window-bar">
            <span aria-hidden className="canvas-lights">
              <i />
              <i />
              <i />
            </span>
            <span className="canvas-window-title">{t('canvas.window.title')}</span>
            <span className="canvas-window-sub font-mono">{t('canvas.window.sub')}</span>
            <span className="canvas-window-links">
              <span>{t('canvas.window.runs')}</span>
              <span>{t('canvas.window.settings')}</span>
              <span className="canvas-window-test">{t('canvas.window.test')}</span>
            </span>
          </div>
          <div className="canvas-stage">
            <div className="canvas-scale">
              <CanvasEdges layout="compact" />
              <CanvasEdgeLabels layout="compact" />
              <CanvasNote layout="compact" />
              {CANVAS_NODES.map((node) => (
                <CanvasNode key={node.id} id={node.id} layout="compact" />
              ))}
              <CopilotBar />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function HeroCanvas() {
  const { t } = useI18n()
  const sheet = useMediaQuery(SHEET_MIN_WIDTH_QUERY)
  return (
    <div data-part="hero-canvas" role="img" aria-label={t('canvas.aria')} className="hero-canvas">
      <div aria-hidden="true">{sheet ? <SheetStage /> : <CompactWindow />}</div>
    </div>
  )
}
