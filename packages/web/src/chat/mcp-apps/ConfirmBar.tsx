/*
 * In-card confirmation area (specs/mcp R28/R30, card R6.7 §2): the ask an App
 * raised — a tool call (server name + tool name, the arguments behind a closed
 * disclosure), a link (the full URL) or a draft message (the text). Buttons
 * 允许 / 拒绝, keyboard reachable, announced as an alert dialog.
 */
import type { ReactNode, Ref } from 'react'
import { useTranslation } from 'react-i18next'

import type { AppConfirmRequest } from './bridge.js'

export interface ConfirmBarProps {
  readonly request: AppConfirmRequest
  readonly serverName: string
  /** The card scrolls the ask into view when it appears (R28/E22). */
  readonly containerRef?: Ref<HTMLDivElement>
  onAllow: () => void
  onDeny: () => void
}

const WRAP_CLASS =
  'mb-2 rounded-[var(--r-md)] border border-l-[3px] border-[color:var(--accent-line)] ' +
  'bg-[color:var(--bg)] px-3 py-2.5 text-[length:var(--fs-13)] text-[color:var(--text)]'

const TITLE_CLASS = 'flex items-center gap-1.5 font-semibold text-[color:var(--text)]'

const BODY_CLASS =
  'mt-1.5 overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-[color:var(--border)] ' +
  'bg-[color:var(--bg-subtle)] px-2.5 py-2 [font-family:var(--mono)] text-[length:var(--fs-13)] text-[color:var(--text-2)]'

const ACTION_CLASS =
  'flex h-7 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border px-3 ' +
  'text-[length:var(--fs-13)] transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const SUMMARY_CLASS =
  'w-fit cursor-pointer rounded-[var(--r-sm)] text-[color:var(--text-3)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

function titleKeyOf(request: AppConfirmRequest): 'app.chat.mcpApps.confirmTool' | 'app.chat.mcpApps.confirmLink' | 'app.chat.mcpApps.confirmMessage' {
  switch (request.kind) {
    case 'tool':
      return 'app.chat.mcpApps.confirmTool'
    case 'link':
      return 'app.chat.mcpApps.confirmLink'
    default:
      return 'app.chat.mcpApps.confirmMessage'
  }
}

export function ConfirmBar({ request, serverName, containerRef, onAllow, onDeny }: ConfirmBarProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div ref={containerRef} data-part="mcp-app-confirm" role="alertdialog" aria-label={t(titleKeyOf(request))} className={WRAP_CLASS}>
      <div className={TITLE_CLASS}>{t(titleKeyOf(request))}</div>
      {request.kind === 'tool' ? (
        <>
          <div className="mt-1.5 text-[color:var(--text-2)]">
            {serverName} · {request.tool}
          </div>
          {/* R28/E22: a long plan must not push 允许 / 拒绝 out of view — closed until opened, then scrolls inside. */}
          <details data-part="mcp-app-confirm-args" className="mt-1.5">
            <summary className={SUMMARY_CLASS}>{t('app.chat.mcpApps.confirmArgs')}</summary>
            <pre className={BODY_CLASS + ' max-h-60 overflow-y-auto'}>{JSON.stringify(request.input, null, 2)}</pre>
          </details>
        </>
      ) : null}
      {request.kind === 'link' ? (
        <div data-part="mcp-app-confirm-url" className={BODY_CLASS}>
          {request.url}
        </div>
      ) : null}
      {request.kind === 'message' ? (
        <div data-part="mcp-app-confirm-text" className={BODY_CLASS}>
          {request.text}
        </div>
      ) : null}
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          data-part="mcp-app-confirm-deny"
          className={ACTION_CLASS + ' border-transparent bg-transparent text-[color:var(--danger)] hover:bg-[color:var(--bg-hover)]'}
          onClick={onDeny}
        >
          {t('app.chat.mcpApps.deny')}
        </button>
        <button
          type="button"
          data-part="mcp-app-confirm-allow"
          className={ACTION_CLASS + ' border-[color:var(--accent)] bg-[color:var(--accent)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95'}
          onClick={onAllow}
        >
          {t('app.chat.mcpApps.allow')}
        </button>
      </div>
    </div>
  )
}
