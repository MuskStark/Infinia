/*
 * Tool call cards (card F2.6, anatomy revised by card U9 / specs/web R97;
 * visual source Cherry Studio's ToolHeader + ToolDisclosure —
 * components/chat/messages/tools/, AGPL-3.0 read-only reference, structure
 * only): one compact bordered card per call — a 14px tool icon in the accent
 * colour, the verb, the muted truncated target, optional ± line counts and
 * duration, and a right-aligned plain-text status indicator in the
 * GenericTools tones (card U-D: coloured 12px text, no pill). Clicking a card expands its tool detail (F2.7): the card calls
 * `onLoadDetail(callId)` once per call, shows a loading state until the
 * promise settles, and caches the result. R11 (a failed call's server error
 * message renders verbatim when expanded) and R23 (the background-task
 * annotation) keep their exact semantics. The former ledger header card
 * ("N steps") and the concise/detailed toggle are gone — Cherry has no such
 * layer; the run wrapper keeps `data-part="activity-card"`.
 */
import { Fragment, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { Effect } from '@infinia/v2-client'

import { CostAmountSchema, type Model } from '@infinia/v2-protocol'

import {
  AlertTriangleIcon,
  ChatBubbleIcon,
  FileIcon,
  FilePenIcon,
  FolderIcon,
  GlobeIcon,
  ListIcon,
  SearchIcon,
  TerminalIcon,
  WrenchIcon,
} from '../messages/icons.js'
import { AppCard } from '../mcp-apps/AppCard.js'
import { formatCost, modelOf } from '../messages/turnCost.js'
import { useModelPricing } from '../messages/useModelPricing.js'
import { appBindingOf } from '../mcp-apps/binding.js'
import { useMcpApps } from '../mcp-apps/context.js'
import { backgroundTaskId, callTarget, diffCounts, stepState, verbOf, type StepState } from './steps.js'
import { ToolDetail } from './ToolDetail.js'
import type { ActivityCall, ToolDetailData } from './types.js'

export interface ActivityCardProps {
  /** This turn's tool calls, each paired with its approval when one exists. */
  calls: readonly ActivityCall[]
  /** Resolves with the detail object for an expanded card (card F2.7). */
  onLoadDetail: (callId: string) => Promise<ToolDetailData>
  /** Search-result rows call it with the match's path and 1-based line. */
  onOpenFile?: ((path: string, line: number) => void) | undefined
}

type StateKey =
  | 'app.chat.activity.state.awaiting'
  | 'app.chat.activity.state.running'
  | 'app.chat.activity.state.succeeded'
  | 'app.chat.activity.state.failed'
  | 'app.chat.activity.state.denied'
  | 'app.chat.activity.state.cancelled'
  | 'app.chat.activity.state.timeout'

const STATE_LABEL: Record<StepState, StateKey> = {
  'awaiting-approval': 'app.chat.activity.state.awaiting',
  running: 'app.chat.activity.state.running',
  succeeded: 'app.chat.activity.state.succeeded',
  failed: 'app.chat.activity.state.failed',
  denied: 'app.chat.activity.state.denied',
  cancelled: 'app.chat.activity.state.cancelled',
  timeout: 'app.chat.activity.state.timeout',
}

/**
 * Status text tones (Cherry GenericTools' plain StatusIndicator, card U-D;
 * card V-D / R154: the tokens carry --warning now, Cherry providers.css
 * amber): no pill background or padding — plain coloured 12px text with the
 * icon. Live invocations read as the accent colour, approval waits as the
 * warning colour, success green, failures in the muted tone with the
 * triangle, and the neutral outcomes grey.
 */
function statusClass(state: StepState): string {
  switch (state) {
    case 'awaiting-approval':
      return 'text-[color:var(--warning)]'
    case 'running':
      return 'text-[color:var(--accent)]'
    case 'succeeded':
      return 'text-[color:var(--success)]'
    case 'failed':
      return 'text-[color:var(--text-3)]'
    default:
      return 'text-[color:var(--text-2)]'
  }
}

/** Tool family icon (Cherry ToolHeader's per-tool glyph slot). */
function ToolGlyph({ tool, effect }: { tool: string; effect: Effect }): ReactNode {
  const CLASS = 'h-3.5 w-3.5 flex-none'
  if (tool.includes('command')) return <TerminalIcon className={CLASS} />
  if (tool.includes('edit')) return <FilePenIcon className={CLASS} />
  if (tool.includes('dir')) return <FolderIcon className={CLASS} />
  if (tool.includes('todo') || tool.includes('plan')) return <ListIcon className={CLASS} />
  if (tool.includes('web') || tool.includes('fetch') || effect === 'network') return <GlobeIcon className={CLASS} />
  if (tool.includes('search')) return <SearchIcon className={CLASS} />
  if (tool.includes('ask') || tool.includes('user')) return <ChatBubbleIcon className={CLASS} />
  return <FileIcon className={CLASS} />
}

/**
 * The `model · cost` text of a completed `task` call (R169 ⑧); null for any
 * other tool, a call that did not complete, or an output carrying neither
 * field. The output is subagents R17's `{text, sessionId, model?, cost?}`:
 * a `null` cost shows the model alone, a malformed figure is ignored.
 */
function taskResultOf(call: ActivityCall, models: readonly Model[]): string | null {
  const { step } = call
  if (step.tool !== 'task' || step.status !== 'completed') return null
  if (typeof step.output !== 'object' || step.output === null || Array.isArray(step.output)) return null
  const record = step.output as Record<string, unknown>
  const modelId = typeof record.model === 'string' && record.model !== '' ? record.model : null
  const parsed = CostAmountSchema.safeParse(record.cost)
  const cost = parsed.success ? parsed.data : null
  if (modelId === null && cost === null) return null
  const label = modelId === null ? null : (modelOf(models, modelId)?.label ?? modelId)
  const costText = cost === null ? null : formatCost(cost)
  return [label, costText].filter((part): part is string => part !== null).join(' · ')
}

interface CardProps {
  readonly call: ActivityCall
  readonly expanded: boolean
  readonly detail: ToolDetailData | undefined
  readonly loading: boolean
  readonly failed: boolean
  readonly onToggle: (callId: string) => void
  readonly onOpenFile: ((path: string, line: number) => void) | undefined
}

/** One compact bordered tool card (specs/web R97). */
function ToolCard({
  call,
  expanded,
  detail,
  loading,
  failed,
  onToggle,
  onOpenFile,
}: CardProps): ReactNode {
  const { t } = useTranslation()
  const apps = useMcpApps()
  const { models } = useModelPricing()
  const { step } = call
  const state = stepState(call)
  const counts = diffCounts(call)
  const target = callTarget(call)
  // specs/web R23 (card W3): the call that started a background task carries
  // `{taskId, …}` in its output; the card annotates itself accordingly.
  const taskId = backgroundTaskId(call)
  // R169 ⑧〔2026-12-26 补〕: a completed `task` call names the child's
  // effective model and what the child turn cost (subagents R17) — an
  // annotation on the row it already has, like the background summary.
  const taskResult = taskResultOf(call, models)
  // S-07 R24 (card R6.7): a completed call whose meta binds a `ui://` App
  // carries its App card right under the row — outside the expand/collapse
  // toggle, mounted as long as the row is.
  const binding = apps === null ? null : appBindingOf(call.step)
  return (
    <div data-part="tool-card" data-call-id={step.callId} data-state={state}>
      <button
        type="button"
        data-part="tool-card-row"
        aria-expanded={expanded}
        onClick={() => {
          onToggle(step.callId)
        }}
        className="flex w-full cursor-pointer items-center gap-2 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] px-3 py-2 text-left text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-subtle)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      >
        <span data-part="tool-icon" className="flex flex-none items-center text-[color:var(--accent)]">
          <ToolGlyph tool={step.tool} effect={step.effect} />
        </span>
        <span data-part="tool-verb" className="flex-none font-medium">
          {t(verbOf(call))}
        </span>
        <span data-part="tool-target" title={target} className="min-w-0 flex-1 truncate text-[color:var(--text-3)]">
          {target}
        </span>
        {taskId !== null ? (
          <span
            data-part="tool-background"
            title={taskId}
            className="flex-none whitespace-nowrap text-[length:var(--fs-12)] text-[color:var(--text-3)]"
          >
            {t('app.chat.activity.backgroundTask', { taskId })}
          </span>
        ) : null}
        {taskResult !== null ? (
          <span
            data-part="tool-cost"
            className="flex-none whitespace-nowrap text-[length:var(--fs-12)] tabular-nums text-[color:var(--text-3)]"
          >
            {taskResult}
          </span>
        ) : null}
        {counts !== null ? (
          <span data-part="tool-diff" className="flex-none [font-family:var(--mono)] text-[length:var(--fs-12)]">
            <span className="text-[color:var(--success)]">+{counts.additions}</span>{' '}
            <span className="text-[color:var(--danger)]">-{counts.deletions}</span>
          </span>
        ) : null}
        {step.durationMs !== undefined ? (
          <span
            data-part="tool-duration"
            className="flex-none whitespace-nowrap text-[length:var(--fs-12)] tabular-nums text-[color:var(--text-3)]"
          >
            {t('app.chat.activity.duration', { seconds: (step.durationMs / 1000).toFixed(1) })}
          </span>
        ) : null}
        <span
          data-part="tool-status"
          data-state={state}
          className={
            'ml-auto flex flex-none items-center gap-1 text-[length:var(--fs-12)] leading-4 ' +
            statusClass(state)
          }
        >
          {state === 'failed' ? <AlertTriangleIcon className="h-[13px] w-[13px] flex-none" /> : null}
          {t(STATE_LABEL[state])}
        </span>
      </button>
      {binding !== null ? (
        <AppCard
          serverId={binding.serverId}
          resourceUri={binding.resourceUri}
          {...(call.step.input !== undefined ? { input: call.step.input } : {})}
          {...(call.step.output !== undefined ? { result: call.step.output } : {})}
          {...(call.step.meta !== undefined ? { meta: call.step.meta } : {})}
          callId={step.callId}
          autoOpen
        />
      ) : null}
      {expanded ? (
        <div
          data-part="step-detail"
          className="rounded-b-[var(--r-md)] border border-t-0 border-[color:var(--border)] px-3 pb-2.5 pt-1.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]"
        >
          {/* specs/web R11 (card W2): a failed call's server error message
              (e.g. the plan-mode denial) renders verbatim so a rejection
              is never hidden behind the status pill. */}
          {call.step.status === 'failed' && call.step.error !== undefined ? (
            <div
              data-part="step-failure"
              role="alert"
              title={call.step.error.code}
              className="mb-1.5 whitespace-pre-wrap break-words text-[color:var(--danger)]"
            >
              {call.step.error.message}
            </div>
          ) : null}
          {loading ? (
            <div data-part="step-loading" role="status">
              {t('app.chat.activity.detail.loading')}
            </div>
          ) : failed ? (
            <div data-part="step-error" role="alert">
              {t('app.chat.activity.detail.error')}
            </div>
          ) : detail === undefined ? null : (
            <ToolDetail detail={detail} onOpenFile={onOpenFile} />
          )}
        </div>
      ) : null}
    </div>
  )
}

/** Removes an id from a set, returning a fresh set either way. */
function omitId(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set)
  next.delete(id)
  return next
}

/**
 * The cards for one run of consecutive activity entries (specs/web R97):
 * one compact bordered card per call, stacked with a small gap. Renders
 * nothing when the run is empty.
 */
export function ActivityCard({
  calls,
  onLoadDetail,
  onOpenFile,
}: ActivityCardProps): ReactNode {
  const { t } = useTranslation()
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [details, setDetails] = useState<ReadonlyMap<string, ToolDetailData>>(() => new Map())
  const [loadingIds, setLoadingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(() => new Set())

  if (calls.length === 0) return null

  const toggleRow = (callId: string): void => {
    if (expandedId === callId) {
      setExpandedId(null)
      return
    }
    setExpandedId(callId)
    // First expansion kicks off the card's one-shot detail load (F2.7).
    if (details.has(callId) || loadingIds.has(callId)) return
    let loading: Promise<ToolDetailData>
    try {
      loading = onLoadDetail(callId)
    } catch {
      setFailedIds((prev) => new Set(prev).add(callId))
      return
    }
    setLoadingIds((prev) => new Set(prev).add(callId))
    void loading.then(
      (resolved) => {
        setDetails((prev) => new Map(prev).set(callId, resolved))
        setLoadingIds((prev) => omitId(prev, callId))
        setFailedIds((prev) => omitId(prev, callId))
      },
      () => {
        setFailedIds((prev) => new Set(prev).add(callId))
        setLoadingIds((prev) => omitId(prev, callId))
      },
    )
  }

  return (
    <section
      data-part="activity-card"
      aria-label={t('app.chat.activity.aria')}
      className="mb-3 ml-10 flex flex-col gap-1.5"
    >
      {calls.map((call) => {
        const callId = call.step.callId
        return (
          <Fragment key={callId}>
            <ToolCard
              call={call}
              expanded={expandedId === callId}
              detail={details.get(callId)}
              loading={loadingIds.has(callId)}
              failed={failedIds.has(callId)}
              onToggle={toggleRow}
              onOpenFile={onOpenFile}
            />
          </Fragment>
        )
      })}
    </section>
  )
}
