/*
 * Tools tab of the MCP server detail (F4.5): the server's tool catalogue
 * (name + description per R20, original pre-sanitising names) with a
 * client-side search box, plus per-tool invocation — a JSON arguments
 * textarea whose result or error renders inline.
 *
 * Invocation rides the real `POST /api/v1/mcp/servers/:id/tools/call` route
 * through the client SDK's `callMcpTool`（〔2026-12-03 补〕, card MCP 收尾）:
 * the narrowed CallToolResult renders as text, `isError:true` included;
 * coded failures (404 TOOL_NOT_FOUND, 502 UPSTREAM_*) render the error line.
 */
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import type { ReactNode } from 'react'

import { useMcpToolsQuery } from './queries.js'
import type { Api } from '@infinia/v2-client'
import type { JsonValue } from '@infinia/v2-protocol'

/** One invocation outcome; `ok:false` carries the protocol error code. */
export type McpToolCallOutcome =
  | { ok: true; content: string }
  | { ok: false; code: string; message?: string }

const SEARCH_CLASS =
  'h-8 w-full max-w-[280px] rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ROW_CLASS = 'rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] px-3.5 py-3'

const INVOKE_BUTTON_CLASS =
  'h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const TEXTAREA_CLASS =
  'mt-2 min-h-[72px] w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] p-2.5 font-mono text-[length:var(--fs-13)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

interface InvokeState {
  tool: string
  argsText: string
  running: boolean
  outcome: McpToolCallOutcome | { ok: false; code: 'INVALID_JSON'; message?: string } | null
}

export interface McpToolsPanelProps {
  serverId: string
  api: Api | null
}

/** Renders one content block: text blocks verbatim, the rest as JSON. */
function contentText(block: unknown): string {
  if (
    typeof block === 'object' &&
    block !== null &&
    !Array.isArray(block) &&
    (block as { type?: unknown }).type === 'text' &&
    typeof (block as { text?: unknown }).text === 'string'
  ) {
    return (block as { text: string }).text
  }
  return JSON.stringify(block)
}

export function McpToolsPanel({ serverId, api }: McpToolsPanelProps): ReactNode {
  const { t } = useTranslation()
  const toolsQuery = useMcpToolsQuery(serverId, api)
  const [search, setSearch] = useState('')
  const [invoke, setInvoke] = useState<InvokeState>({
    tool: '',
    argsText: '{}',
    running: false,
    outcome: null,
  })

  const tools = toolsQuery.data?.items ?? []
  const needle = search.trim().toLowerCase()
  const visible =
    needle === '' ? tools : tools.filter((tool) => tool.name.toLowerCase().includes(needle) || tool.description.toLowerCase().includes(needle))

  const openInvoke = (tool: string): void => {
    setInvoke({ tool, argsText: '{}', running: false, outcome: null })
  }

  const runTool = (): void => {
    let args: unknown
    try {
      args = JSON.parse(invoke.argsText)
    } catch {
      setInvoke((state) => ({ ...state, outcome: { ok: false, code: 'INVALID_JSON' } }))
      return
    }
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      setInvoke((state) => ({ ...state, outcome: { ok: false, code: 'INVALID_JSON' } }))
      return
    }
    if (api === null) return
    setInvoke((state) => ({ ...state, running: true, outcome: null }))
    api.mcp
      .callMcpTool(serverId, { name: invoke.tool, arguments: args as Record<string, JsonValue> })
      .then((result) => {
        const text = result.content.map(contentText).join('\n')
        setInvoke((state) => ({ ...state, running: false, outcome: { ok: true, content: text } }))
      })
      .catch((error: unknown) => {
        const carrier = (typeof error === 'object' && error !== null ? error : {}) as {
          code?: unknown
          message?: unknown
        }
        setInvoke((state) => ({
          ...state,
          running: false,
          outcome: {
            ok: false,
            code: typeof carrier.code === 'string' ? carrier.code : 'CALL_FAILED',
            ...(typeof carrier.message === 'string' && carrier.message !== ''
              ? { message: carrier.message }
              : {}),
          },
        }))
      })
  }

  if (toolsQuery.isError) {
    return (
      <p data-part="tools-error" className="mt-3 text-[length:var(--fs-13)] text-[color:var(--danger)]">
        {t('app.mcp.tools.loadFailed')}
      </p>
    )
  }

  return (
    <div data-part="tools-panel">
      <input
        type="search"
        value={search}
        placeholder={t('app.mcp.tools.search')}
        aria-label={t('app.mcp.tools.search')}
        data-part="tools-search"
        onChange={(event) => {
          setSearch(event.target.value)
        }}
        className={`${SEARCH_CLASS} mt-3`}
      />
      {visible.length === 0 ? (
        <p className="mt-3 text-[length:var(--fs-13)] text-[color:var(--text-3)]">{t('app.mcp.tools.empty')}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2" aria-label={t('app.mcp.tools.tab')}>
          {visible.map((tool) => (
            <li key={tool.name} className={ROW_CLASS} data-part="tool-row" data-tool={tool.name}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-mono text-[length:var(--fs-14)] font-medium text-[color:var(--text)]">{tool.name}</p>
                  <p className="mt-0.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]">{tool.description}</p>
                </div>
                <button
                  type="button"
                  data-part="tool-invoke"
                  onClick={() => {
                    openInvoke(tool.name)
                  }}
                  className={INVOKE_BUTTON_CLASS}
                >
                  {t('app.mcp.tools.invoke')}
                </button>
              </div>
              {invoke.tool === tool.name ? (
                <div data-part="invoke-form" className="mt-3 border-t border-[color:var(--border)] pt-3">
                  <label className="text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">
                    {t('app.mcp.tools.params')}
                  </label>
                  <textarea
                    value={invoke.argsText}
                    aria-label={t('app.mcp.tools.params')}
                    data-part="invoke-args"
                    onChange={(event) => {
                      setInvoke((state) => ({ ...state, argsText: event.target.value }))
                    }}
                    className={TEXTAREA_CLASS}
                  />
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      data-part="invoke-run"
                      disabled={invoke.running || api === null}
                      onClick={runTool}
                      className={`${INVOKE_BUTTON_CLASS} border-[color:var(--accent)] font-medium text-[color:var(--text)] disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {invoke.running ? t('app.mcp.tools.running') : t('app.mcp.tools.run')}
                    </button>
                  </div>
                  {invoke.outcome !== null ? <InvokeOutcome outcome={invoke.outcome} /> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function InvokeOutcome({
  outcome,
}: {
  outcome: McpToolCallOutcome | { ok: false; code: 'INVALID_JSON'; message?: string }
}): ReactNode {
  const { t } = useTranslation()
  if (outcome.ok) {
    return (
      <div data-part="invoke-result" data-outcome="success" className="mt-2">
        <p className="text-[length:var(--fs-13)] font-medium text-[color:var(--success)]">{t('app.mcp.tools.result')}</p>
        <pre className="mt-1 overflow-auto whitespace-pre-wrap rounded-[var(--r-sm)] bg-[color:var(--bg-subtle)] p-2.5 font-mono text-[length:var(--fs-13)] text-[color:var(--text)]">
          {outcome.content}
        </pre>
      </div>
    )
  }
  const label =
    outcome.code === 'INVALID_JSON'
      ? t('app.mcp.tools.invalidJson')
      : t('app.mcp.tools.resultError', { code: outcome.code })
  return (
    <div data-part="invoke-result" data-outcome="error" className="mt-2">
      <p className="text-[length:var(--fs-13)] text-[color:var(--danger)]">{label}</p>
      {outcome.message !== undefined && outcome.message !== '' ? (
        <p className="mt-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{outcome.message}</p>
      ) : null}
    </div>
  )
}
