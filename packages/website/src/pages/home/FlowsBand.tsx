import { useI18n, type Messages } from '../../i18n/index.js'
import { CanvasNodeCard } from '../../components/hero/CanvasNodeCard.js'
import { SectionTitle } from './SectionTitle.js'

/*
 * The flows band (specs/website R51, E36): the second claim became its own
 * strip right after the claims index. The three entries sit beside the
 * branch drawing and the run ledger — both illustrations reusing the hero
 * canvas' node, edge and label markup (R49's building blocks), their whole
 * content aria-hidden behind the labelled `role="img"` branch. The honey of
 * --path stays on the run track: the walked upper edge and the ledger's
 * paused row (E36). The stylesheet of the drawing and the ledger lives in
 * `styles/flows.css`.
 */

interface FlowEntry {
  nameKey: keyof Messages
  bodyKey: keyof Messages
}

const FLOW_ENTRIES: readonly [FlowEntry, FlowEntry, FlowEntry] = [
  { nameKey: 'claims.band2.entry1.name', bodyKey: 'claims.band2.entry1.body' },
  { nameKey: 'claims.band2.entry2.name', bodyKey: 'claims.band2.entry2.body' },
  { nameKey: 'claims.band2.entry3.name', bodyKey: 'claims.band2.entry3.body' },
]

/** The mono number at the head of each entry (R51: 01-03). */
const ENTRY_NUMBERS = ['01', '02', '03'] as const

interface LedgerRow {
  nameKey: keyof Messages
  detailKey: keyof Messages
  statusKey: keyof Messages
}

/** The five rows of the one recorded run (R51); the fourth is the paused one. */
const LEDGER_ROWS: readonly [LedgerRow, LedgerRow, LedgerRow, LedgerRow, LedgerRow] = [
  { nameKey: 'canvas.ledger.row1.name', detailKey: 'canvas.ledger.row1.detail', statusKey: 'canvas.ledger.row1.status' },
  { nameKey: 'canvas.ledger.row2.name', detailKey: 'canvas.ledger.row2.detail', statusKey: 'canvas.ledger.row2.status' },
  { nameKey: 'canvas.ledger.row3.name', detailKey: 'canvas.ledger.row3.detail', statusKey: 'canvas.ledger.row3.status' },
  { nameKey: 'canvas.ledger.row4.name', detailKey: 'canvas.ledger.row4.detail', statusKey: 'canvas.ledger.row4.status' },
  { nameKey: 'canvas.ledger.row5.name', detailKey: 'canvas.ledger.row5.detail', statusKey: 'canvas.ledger.row5.status' },
]

/** The mono number at the head of each ledger row (R51: 01-05). */
const LEDGER_NUMBERS = ['01', '02', '03', '04', '05'] as const

/** The two edges of the branch on the 720x360 system (R51), from the cond ports. */
const BRANCH_EDGES: readonly [{ kind: 'walked' | 'pending'; d: string }, { kind: 'walked' | 'pending'; d: string }] = [
  { kind: 'walked', d: 'M128,166 C128,68 200,68 376,68' },
  { kind: 'pending', d: 'M128,222 C128,282 200,282 376,282' },
]

/**
 * The branch drawing (R51): the condition on the left, the matched path a
 * honey solid line up to the paused node, the unmatched path a dashed line
 * down to the queued one. Horizontal shares of the 720 stage, vertical px.
 */
function FlowBranch() {
  const { t } = useI18n()
  return (
    <div data-part="flow-branch" role="img" aria-label={t('canvas.branch.aria')} className="flow-branch">
      <div aria-hidden="true">
        <svg
          className="canvas-edges"
          viewBox="0 0 720 360"
          preserveAspectRatio="none"
          aria-hidden
          focusable="false"
        >
          {BRANCH_EDGES.map((edge) => (
            <path key={edge.kind} data-edge={edge.kind} className={`canvas-edge-${edge.kind}`} d={edge.d} />
          ))}
        </svg>
        {/* The labels sit mid-edge: 35% across, above and below the fork. */}
        <span className="canvas-edge-label" style={{ left: '35%', top: '110px' }}>
          {t('canvas.label.match')}
        </span>
        <span className="canvas-edge-label" style={{ left: '35%', top: '250px' }}>
          {t('canvas.label.nomatch')}
        </span>
        <CanvasNodeCard id="cond" left={`${(16 / 720) * 100}%`} top="166px" />
        <CanvasNodeCard id="warn" top="40px" className="canvas-node-branch-right" />
        <CanvasNodeCard id="write" top="254px" className="canvas-node-branch-right" />
      </div>
    </div>
  )
}

/** The run ledger (R51): the header line and the five rows of one run. */
function RunLedger() {
  const { t } = useI18n()
  return (
    <div data-part="run-ledger" aria-label={t('canvas.ledger.aria')} className="run-ledger mt-4 font-mono">
      <div className="ledger-meta">
        <span>{t('canvas.ledger.run')}</span>
        <span>{t('canvas.ledger.trigger')}</span>
        <span>{t('canvas.ledger.at')}</span>
      </div>
      {LEDGER_ROWS.map((row, index) => {
        // Only the fourth row is the run's pause (R51): honey ground, the
        // inset honey edge and the darker honey status.
        const paused = index === 3
        return (
          <div
            key={row.nameKey}
            data-part="ledger-row"
            data-state={paused ? 'paused' : undefined}
            className={paused ? 'ledger-row ledger-row-paused' : 'ledger-row'}
          >
            <span className="ledger-idx">{LEDGER_NUMBERS[index]}</span>
            <span className="ledger-name">{t(row.nameKey)}</span>
            <span className="ledger-detail">{t(row.detailKey)}</span>
            <span className="ledger-state">
              {paused && <span aria-hidden className="ledger-pause-dot" />}
              {t(row.statusKey)}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/** The flows band between the claims index and the open-source band. */
export function FlowsBand() {
  const { t } = useI18n()
  return (
    <section
      data-part="flows"
      className="border-y border-[color:var(--border)] bg-[color:var(--bg-subtle)] py-[104px]"
    >
      <div className="site-container">
        <SectionTitle title={t('claims.band2.title')} subtitle={t('claims.band2.subtitle')} />
        <div className="mt-12 grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-16">
          <div className="min-w-0 lg:col-span-5">
            {FLOW_ENTRIES.map((entry, index) => (
              <div
                key={entry.nameKey}
                data-part="flow-entry"
                className={`border-t border-[color:var(--border-strong)] py-5 ${
                  index === FLOW_ENTRIES.length - 1 ? 'border-b border-b-[color:var(--border-strong)]' : ''
                }`}
              >
                <div className="flex items-baseline gap-3">
                  <span className="font-mono text-[12px] text-[color:var(--text-3)]">{ENTRY_NUMBERS[index]}</span>
                  <h3 className="text-[16px] font-medium leading-[1.4] text-[color:var(--text)]">{t(entry.nameKey)}</h3>
                </div>
                <p className="mt-2 text-[14.5px] leading-[1.6] text-[color:var(--text-2)]">{t(entry.bodyKey)}</p>
              </div>
            ))}
          </div>
          <div className="min-w-0 lg:col-span-7">
            <FlowBranch />
            <RunLedger />
          </div>
        </div>
      </div>
    </section>
  )
}
