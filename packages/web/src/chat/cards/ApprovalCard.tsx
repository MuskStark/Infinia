/*
 * Approval card (card F2.8; card U-D realigns the frame to Cherry Studio's
 * PermissionRequestComposer — composer/variants/PermissionRequestComposer.tsx,
 * AGPL-3.0 read-only reference, measurements only): a 17px-rounded card with
 * a 0.5px border and 10px padding for one pending tool action — the tool
 * name in a muted pill, the command in monospace, the reason, and one
 * button per decision the server offered (deny neutral outlined, allow-once
 * outlined, allow-always filled primary) with `Enter`/`Esc` key hints.
 * Once resolved (the client folds `approval.resolved` into
 * `approvals[].resolution`, so timeout and cancel land here exactly like a
 * user decision) the actions are replaced by a retained "已允许 / 已拒绝"
 * line whose wording follows `by`. Card U-F (Cherry composer overrides):
 * while the approval is PENDING the card mounts in the composer slot
 * (PendingRequestSlot) instead of the transcript — no separate composer
 * hint any more; the card is the interface.
 *
 * Props-driven by design: the card never calls HTTP itself — `onResolve`
 * hands the decision to the shell, which owns `POST /api/v1/approvals/:id`.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApprovalOption, Effect, ResolvedBy } from '@infinia/v2-client'
import { Kbd } from '@infinia/v2-ui'

import { toolNameKey } from '../activity/toolNames.js'

/** What an `approval.resolved` event carries, folded into the entry. */
export interface ApprovalResolution {
  decision: ApprovalOption
  by: ResolvedBy
}

/**
 * The `approvals` entry shape from the client SessionView
 * (`@infinia/v2-client` `PendingApproval`); structural, so a freshly
 * resolved entry and a refetched resource both fit. `tool`/`effect` ride
 * along from the entry's activity step when one exists — the card then
 * localizes the title and reason instead of showing the server's English
 * developer messages (§9.4 walkthrough fix 3).
 */
export interface ApprovalCardData {
  approvalId: string
  title: string
  command?: string | undefined
  reason: string
  options: readonly ApprovalOption[]
  resolution?: ApprovalResolution | undefined
  /** The acting tool's identifier, from the step the approval pauses. */
  tool?: string | undefined
  /** The step's effect; picks the localized reason wording. */
  effect?: Effect | undefined
  /**
   * The paused step's tool input (specs/web R12, card W2): the plan card
   * reads `input.plan` off an `exit-plan-mode` approval.
   */
  toolInput?: unknown
}

export interface ApprovalCardProps {
  /** The approvals entry from the folded SessionView. */
  approval: ApprovalCardData
  /** Resolution override; defaults to `approval.resolution` when absent. */
  resolved?: ApprovalResolution | undefined
  /** Called once per click; the shell resolves via POST /approvals/:id. */
  onResolve?: ((decision: ApprovalOption) => void) | undefined
}

/** Button order (Cherry inline row): deny left, the primary allow right. */
const DECISION_ORDER: readonly ApprovalOption[] = ['deny', 'allow-once', 'allow-always']

const BUTTON_CLASS =
  // 〔2026-12-27 真机修订〕never shrink: in the run record's narrow card a shrunken button
  // wrapped its label one character per line; the row wraps onto a second line instead.
  'inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] ' +
  'border px-3.5 text-[length:var(--fs-13)] transition-colors ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

const BUTTON_STYLE: Record<ApprovalOption, string> = {
  // Card U-D (Cherry PermissionRequestComposer): deny is a neutral outlined
  // button, not a danger-text ghost.
  deny:
    BUTTON_CLASS +
    ' border-[color:var(--border)] bg-transparent text-[color:var(--text)] ' +
    'hover:bg-[color:var(--bg-hover)]',
  'allow-once':
    BUTTON_CLASS +
    ' border-[color:var(--border-strong)] bg-[color:var(--bg)] text-[color:var(--text)] ' +
    'hover:bg-[color:var(--bg-subtle)]',
  'allow-always':
    BUTTON_CLASS +
    ' border-[color:var(--accent)] bg-[color:var(--accent)] font-semibold ' +
    'text-[color:var(--text-on-accent)] hover:brightness-95',
}

/** The Enter / Esc key hints (Cherry PermissionRequestComposer's Kbd chips). */
const KEY_HINT_CLASS =
  'rounded-md border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-1.5 py-0.5 ' +
  'text-[length:var(--fs-12)] font-normal text-[color:var(--text-2)] shadow-none'

/** Localized reason wording per effect (the sandbox level is the server's). */
const REASON_KEYS: Record<Effect, 'app.chat.approval.reason.read' | 'app.chat.approval.reason.write' | 'app.chat.approval.reason.execute' | 'app.chat.approval.reason.network'> = {
  read: 'app.chat.approval.reason.read',
  write: 'app.chat.approval.reason.write',
  execute: 'app.chat.approval.reason.execute',
  network: 'app.chat.approval.reason.network',
}

/** The plan text of an `exit-plan-mode` input, or undefined when absent. */
function planTextOf(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined
  const plan = (input as Record<string, unknown>).plan
  return typeof plan === 'string' && plan !== '' ? plan : undefined
}

function InfoIcon(): ReactNode {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 flex-none text-[color:var(--text-3)]">
      <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <line x1="8" y1="7.2" x2="8" y2="11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8" cy="4.9" r="0.9" fill="currentColor" />
    </svg>
  )
}

function ResolvedMark({ allowed }: { allowed: boolean }): ReactNode {
  return allowed ? (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 flex-none text-[color:var(--success)]">
      <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="m5.2 8.2 2 2 3.6-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 flex-none text-[color:var(--danger)]">
      <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="m5.5 5.5 5 5m0-5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

export function ApprovalCard({ approval, resolved, onResolve }: ApprovalCardProps): ReactNode {
  const { t } = useTranslation()
  const [pendingDecision, setPendingDecision] = useState<ApprovalOption | null>(null)
  const resolution = resolved ?? approval.resolution
  const isResolved = resolution !== undefined

  const resolve = (decision: ApprovalOption): void => {
    if (pendingDecision !== null) return
    setPendingDecision(decision)
    onResolve?.(decision)
  }

  const headline =
    resolution !== undefined && resolution.decision !== 'deny'
      ? t('app.chat.approval.resolvedAllowed')
      : t('app.chat.approval.resolvedDenied')
  const byDetail = (): string => {
    switch (resolution?.by) {
      case 'user':
        return t('app.chat.approval.resolvedBy.user')
      case 'timeout':
        return t('app.chat.approval.resolvedBy.timeout')
      case 'cancel':
        return t('app.chat.approval.resolvedBy.cancel')
      // C34: a PermissionRequest hook auto-resolved the approval (hooks R15).
      case 'hook':
        return t('app.chat.approval.resolvedBy.hook')
      default:
        return ''
    }
  }

  // The server's title/reason are English developer messages (protocol
  // convention). With tool/effect on the entry they become localized copy;
  // the raw strings stay in title attributes for triage. A known tool shows
  // its display name, an unknown tool keeps its identifier, and without a
  // tool the card shows the server title as before. The exit-plan-mode
  // approval is the plan card (specs/web R12, card W2): a fixed 批准计划
  // title and the plan text in a readable block above the decisions.
  const isPlanApproval = approval.tool === 'exit-plan-mode'
  const planText = isPlanApproval ? planTextOf(approval.toolInput) : undefined
  const nameKey = approval.tool === undefined ? null : toolNameKey(approval.tool)
  const displayTitle = isPlanApproval
    ? t('app.chat.approval.plan.title')
    : nameKey !== null
      ? t(nameKey)
      : (approval.tool ?? approval.title)
  const displayReason = approval.effect === undefined ? approval.reason : t(REASON_KEYS[approval.effect])

  return (
    <section
      data-part="approval-card"
      data-approval-id={approval.approvalId}
      data-resolved={isResolved ? 'true' : 'false'}
      aria-live="polite"
      aria-busy={pendingDecision !== null}
      // Card U-D (Cherry PermissionRequestComposer): 17px radius, 0.5px
      // border, 10px padding, the md shadow — the accent left edge is gone.
      className={
        'mb-[14px] ml-[38px] rounded-[17px] border-[0.5px] border-[color:var(--border)] ' +
        'bg-[color:var(--bg)] p-2.5 shadow-[var(--shadow-md)]'
      }
    >
      <div className="flex min-w-0 items-center gap-2">
        {/* The tool name reads as a muted pill (Cherry's processing pill
            tone: full radius, muted ground, 11px, 2px×8px padding). */}
        <span
          data-part="approval-title"
          title={approval.title}
          className={
            'inline-flex max-w-full items-center truncate rounded-full ' +
            'bg-[color:var(--bg-muted)] px-2 py-0.5 text-[11px] leading-4 ' +
            'text-[color:var(--text-2)]'
          }
        >
          {displayTitle}
        </span>
      </div>
      {approval.command !== undefined && approval.command !== '' ? (
        <pre
          data-part="approval-command"
          className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-2.5 py-2 font-[family-name:var(--mono)] text-[length:var(--fs-13)] text-[color:var(--text)]"
        >
          {approval.command}
        </pre>
      ) : null}
      <div
        data-part="approval-reason"
        className="mt-2 flex items-center gap-1.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]"
      >
        <InfoIcon />
        <span title={approval.reason}>{displayReason}</span>
      </div>
      {/* specs/web R12 (card W2): the presented plan, pre-wrap so the
          model's own line breaks survive; shown while pending and kept in
          the resolved view like the command block. */}
      {planText !== undefined ? (
        <pre
          data-part="approval-plan"
          className="mt-2 max-h-[280px] overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-2.5 py-2 font-[family-name:var(--font)] text-[length:var(--fs-13)] leading-[1.6] text-[color:var(--text)]"
        >
          {planText}
        </pre>
      ) : null}
      {isResolved && resolution !== undefined ? (
        <div
          data-part="approval-resolved"
          data-decision={resolution.decision}
          data-by={resolution.by}
          className="flex items-center gap-1.5 pt-2.5 text-[length:var(--fs-13)]"
        >
          <ResolvedMark allowed={resolution.decision !== 'deny'} />
          <span
            className={
              'font-semibold ' +
              (resolution.decision === 'deny'
                ? 'text-[color:var(--danger)]'
                : 'text-[color:var(--success)]')
            }
          >
            {headline}
          </span>
          <span aria-hidden="true" className="text-[color:var(--text-3)]">
            ·
          </span>
          <span className="text-[color:var(--text-2)]" data-part="approval-resolved-by">
            {byDetail()}
          </span>
        </div>
      ) : (
        <div
          data-part="approval-actions"
          className="flex flex-wrap justify-end gap-2 pt-2.5"
        >
          {pendingDecision !== null ? (
            <span role="status" className="sr-only">
              {t('app.chat.approval.pending')}
            </span>
          ) : null}
          {DECISION_ORDER.filter((decision) => approval.options.includes(decision)).map(
            (decision) => (
              <button
                key={decision}
                type="button"
                data-decision={decision}
                disabled={pendingDecision !== null}
                className={BUTTON_STYLE[decision]}
                onClick={() => {
                  resolve(decision)
                }}
              >
                {decision === 'deny'
                  ? t('app.chat.approval.deny')
                  : decision === 'allow-once'
                    ? t('app.chat.approval.allowOnce')
                    : t('app.chat.approval.allowAlways')}
                {/* Card U-D (Cherry PermissionRequestComposer): key hints —
                    Enter on the primary allow (accept first, like Cherry),
                    Esc on deny. */}
                {decision === 'allow-once' ? (
                  <Kbd aria-hidden="true" className={KEY_HINT_CLASS}>
                    Enter
                  </Kbd>
                ) : null}
                {decision === 'deny' ? (
                  <Kbd aria-hidden="true" className={KEY_HINT_CLASS}>
                    Esc
                  </Kbd>
                ) : null}
              </button>
            ),
          )}
        </div>
      )}
    </section>
  )
}
