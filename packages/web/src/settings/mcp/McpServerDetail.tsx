/*
 * Detail page of the MCP servers settings (specs/web/SPEC.md R88, card U8;
 * Cherry Studio `McpSettings.tsx` + `components/mcp/McpServerFields.tsx`
 * 2.2.6, AGPL-3.0, rewritten for this project): the back arrow + name +
 * connection badge + enable switch header, the 通用/工具/提示词/资源 segmented
 * tabs (prompts/resources have no routes here and render disabled), the
 * general form in Cherry's field order (name + type select · description ·
 * command/URL · args/env or the masked headers editor · long-running/timeout)
 * and the delete/save footer. Fields the protocol cannot persist (description,
 * env, long-running, timeout) render disabled — never faked.
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api, ApiError } from '@infinia/v2-client'
import type { McpServer, McpTransport, TestResult } from '@infinia/v2-protocol'
import { McpTransports } from '@infinia/v2-protocol'
import { SegmentedControl, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, useDialog, useToast } from '@infinia/v2-ui'

import { ContentColumn } from '../../app/ContentColumn.js'
import { ArrowLeftIcon, SaveIcon, TrashIcon } from '../pageIcons.js'
import { McpHeadersEditor } from './McpHeadersEditor.js'
import { McpToolsPanel } from './McpToolsPanel.js'
import { formErrorKey, initFormState, toCreateBody, toUpdateBody, type McpServerFormState } from './form.js'
import { statusBadgeClass, statusLabelKey, typeSelectLabelKey } from './status.js'

const LABEL_CLASS = 'text-[length:var(--fs-13)] font-medium text-[color:var(--text)]'

const INPUT_CLASS =
  'h-8 w-full min-w-0 rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const TEXTAREA_CLASS =
  'min-h-[64px] w-full rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] px-3 py-2 font-[family-name:var(--mono)] text-[length:var(--fs-13)] leading-5 text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const BACK_BUTTON_CLASS =
  '-ml-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const GHOST_BUTTON_CLASS =
  'flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-2 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const DELETE_BUTTON_CLASS =
  'flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-2 text-[length:var(--fs-13)] text-[color:var(--danger)] opacity-60 transition-colors hover:bg-[color:var(--danger-soft)] hover:opacity-100 focus-visible:opacity-100 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const SAVE_BUTTON_CLASS =
  'flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const RUNTIME_ROW_CLASS =
  'flex h-14 min-w-0 flex-row items-center justify-between gap-4 rounded-[var(--r-md)] border border-[color:var(--border)] px-3'

const FIELD_GRID_CLASS = 'grid grid-cols-1 items-start gap-x-4 gap-y-4 min-[900px]:grid-cols-2'

type DetailTab = 'general' | 'tools' | 'prompts' | 'resources'

type TestState =
  | { phase: 'idle' }
  | { phase: 'running' }
  | { phase: 'success'; latencyMs: number }
  | { phase: 'failed'; code: string; message: string }

export interface McpServerDetailProps {
  server: McpServer | null
  api: Api | null
  /** Back to the list (the `?server=` seam clears). */
  onBack: () => void
  /** Notifies the parent so the list and caches reflect the change. */
  onSaved: (server: McpServer) => void
  onDeleted: (id: string) => void
  onEnabled: (server: McpServer) => void
}

export function McpServerDetail({ server, api, onBack, onDeleted, onEnabled, onSaved }: McpServerDetailProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const [form, setForm] = useState<McpServerFormState>(() => initFormState(server))
  const [formError, setFormError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [test, setTest] = useState<TestState>({ phase: 'idle' })
  const [tab, setTab] = useState<DetailTab>('general')

  const serverId = server?.id ?? null
  // S-07 R31 (card R6.7 §5): built-in servers render read-only — only the enabled switch PATCHes, delete is off, the test is hidden.
  const builtin = server?.transport === 'builtin'

  useEffect(() => {
    setForm(initFormState(server))
    setFormError(null)
    setDirty(false)
    setTest({ phase: 'idle' })
    setTab('general')
    // Re-init only when switching entries; a re-render with the same id must
    // not clobber in-progress edits. `server` is intentionally not a
    // dependency — only its identity in the route selection is.
  }, [serverId])

  const originalHeaders = server?.headers
  const patchForm = (patch: Partial<McpServerFormState>): void => {
    setForm((state) => ({ ...state, ...patch }))
    setFormError(null)
    setDirty(true)
  }

  const save = (): void => {
    const errorKey = formErrorKey(form, originalHeaders)
    if (errorKey !== null) {
      setFormError(errorKey)
      return
    }
    if (api === null || saving) return
    setSaving(true)
    const request =
      server === null
        ? api.mcp.createMcpServer(toCreateBody(form, originalHeaders))
        : api.mcp.updateMcpServer(server.id, toUpdateBody(form, originalHeaders))
    request
      .then((saved) => {
        setSaving(false)
        setDirty(false)
        toast.success(t('app.mcp.form.saved'))
        onSaved(saved)
      })
      .catch(() => {
        setSaving(false)
        toast.error(t('app.mcp.form.saveFailed'))
      })
  }

  const remove = (): void => {
    if (server === null || api === null || deleting) return
    setDeleting(true)
    void dialog
      .confirm({
        title: t('app.mcp.delete.confirmTitle'),
        message: t('app.mcp.delete.confirmMessage', { name: server.name }),
        confirmLabel: t('app.mcp.delete.confirm'),
        cancelLabel: t('app.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (!confirmed) {
          setDeleting(false)
          return
        }
        return api.mcp.deleteMcpServer(server.id).then(
          () => {
            toast.success(t('app.mcp.delete.deleted'))
            onDeleted(server.id)
          },
          () => {
            setDeleting(false)
            toast.error(t('app.mcp.delete.failed'))
          },
        )
      })
  }

  /** Header switch: the immediate PATCH `{enabled}` from F4.5. */
  const toggleEnabled = (): void => {
    if (server === null || api === null) return
    const next = !form.enabled
    setForm((state) => ({ ...state, enabled: next }))
    api.mcp
      .updateMcpServer(server.id, { enabled: next })
      .then((updated) => {
        onEnabled(updated)
      })
      .catch(() => {
        setForm((state) => ({ ...state, enabled: !next }))
        toast.error(t('app.mcp.form.saveFailed'))
      })
  }

  const runTest = (): void => {
    if (server === null || api === null || test.phase === 'running') return
    setTest({ phase: 'running' })
    api.mcp
      .testMcpServer(server.id)
      .then((result: TestResult) => {
        if (result.ok) {
          setTest({ phase: 'success', latencyMs: result.latencyMs ?? 0 })
        } else {
          setTest({ phase: 'failed', code: result.error?.code ?? 'UNKNOWN', message: result.error?.message ?? '' })
        }
      })
      .catch((error: ApiError) => {
        setTest({ phase: 'failed', code: error.code, message: error.message })
      })
  }

  return (
    <div data-part="server-detail" data-server-id={serverId ?? 'new'} className="flex min-w-0 flex-1 flex-col">
      {/* R128 ② (card R9.4): the shared 1024px column clips; the form area below keeps its own scroll region. */}
      <ContentColumn data-part="settings-column" width="wide" scroll={false} className="flex-1">
        {/* Header: back · name · connection badge · test · enable switch. */}
        <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 pb-3">
          <button
            type="button"
            aria-label={t('app.mcp.form.back')}
            title={t('app.mcp.form.back')}
            data-part="detail-back"
            onClick={onBack}
            className={BACK_BUTTON_CLASS}
          >
            <ArrowLeftIcon />
          </button>
          <span data-part="detail-name" className="block min-w-0 truncate text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
            {server === null ? t('app.mcp.form.new') : form.name !== '' ? form.name : server.name}
          </span>
          {server !== null ? (
            <span
              data-part="server-status"
              data-status={server.status}
              className={`inline-flex h-[18px] items-center whitespace-nowrap rounded-full px-1.5 text-[length:var(--fs-12)] leading-none ${statusBadgeClass(server.status)}`}
            >
              {t(statusLabelKey(server.status))}
            </span>
          ) : null}
          {builtin ? (
            <span data-part="server-builtin-badge" className="inline-flex h-[18px] items-center whitespace-nowrap rounded-full bg-[color:var(--bg-muted)] px-1.5 text-[length:var(--fs-12)] leading-none text-[color:var(--text-2)]">
              {t('app.chat.mcpApps.builtinBadge')}
            </span>
          ) : null}
          {server !== null && !builtin ? (
            <button
              type="button"
              data-part="server-test"
              onClick={runTest}
              disabled={test.phase === 'running'}
              className={GHOST_BUTTON_CLASS}
            >
              {test.phase === 'running' ? t('app.mcp.test.running') : t('app.mcp.test.run')}
            </button>
          ) : null}
          <span className="ml-auto flex shrink-0 items-center">
            <Switch
              checked={form.enabled}
              aria-label={t('app.mcp.form.enabled')}
              data-part="server-enabled"
              data-enabled={form.enabled ? 'true' : 'false'}
              disabled={api === null}
              onCheckedChange={toggleEnabled}
              className="data-[state=checked]:bg-[color:var(--success)]"
            />
          </span>
        </div>
        <TestResultLine state={test} />
        {formError !== null ? (
          <p data-part="form-error" className="mb-2 text-[length:var(--fs-13)] text-[color:var(--danger)]">
            {t(formError)}
          </p>
        ) : null}
        {server !== null && server.status === 'failed' && server.lastError !== undefined ? (
          <p data-part="server-last-error" className="mb-2 text-[length:var(--fs-13)] text-[color:var(--danger)]">
            {t('app.mcp.form.lastError')}: {server.lastError}
          </p>
        ) : null}

        {/* Tabs: 通用 / 工具 / 提示词 (no routes) / 资源 (no routes). */}
        <div className="flex min-w-0 shrink-0 items-center justify-between gap-2 pb-2">
          <SegmentedControl<DetailTab>
            value={tab}
            onValueChange={setTab}
            size="sm"
            aria-label={t('app.settings.section.mcp')}
            options={[
              { value: 'general', label: t('app.mcp.tab.general') },
              { value: 'tools', label: t('app.mcp.tools.tab') },
              { value: 'prompts', label: t('app.mcp.tab.prompts'), disabled: true },
              { value: 'resources', label: t('app.mcp.tab.resources'), disabled: true },
            ]}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          {tab === 'tools' && server !== null ? (
            <McpToolsPanel serverId={server.id} api={api} />
          ) : (
            <div className={FIELD_GRID_CLASS} data-part="server-form">
              <Field label={t('app.mcp.form.name')} htmlFor="mcp-name">
                <input
                  id="mcp-name"
                  type="text"
                  value={form.name}
                  placeholder={t('app.mcp.form.namePlaceholder')}
                  data-part="server-name"
                  disabled={builtin}
                  onChange={(event) => {
                    patchForm({ name: event.target.value })
                  }}
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label={t('app.mcp.type.label')}>
                <Select
                  value={form.transport}
                  disabled={builtin}
                  onValueChange={(value) => {
                    patchForm({ transport: value as McpTransport })
                  }}
                >
                  <SelectTrigger
                    aria-label={t('app.mcp.type.label')}
                    data-part="transport-select"
                    className="h-8 w-full rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {McpTransports.map((transport) => (
                      <SelectItem key={transport} value={transport} data-part="transport-option" data-transport={transport}>
                        {t(typeSelectLabelKey(transport))}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {/* R88: the protocol has no description field — rendered, not wired. */}
              <div className="col-span-1 min-[900px]:col-span-2">
                <Field label={t('app.mcp.form.description')} htmlFor="mcp-description">
                  <textarea
                    id="mcp-description"
                    rows={2}
                    disabled
                    placeholder={t('app.mcp.form.description')}
                    data-part="server-description"
                    className={`${TEXTAREA_CLASS} min-h-16`}
                  />
                </Field>
              </div>

              {form.transport === 'stdio' ? (
                <>
                  <Field label={t('app.mcp.form.command')} htmlFor="mcp-command">
                    <input
                      id="mcp-command"
                      type="text"
                      value={form.command}
                      placeholder={t('app.mcp.form.commandPlaceholder')}
                      data-part="server-command"
                      onChange={(event) => {
                        patchForm({ command: event.target.value })
                      }}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <Field label={t('app.mcp.form.args')} htmlFor="mcp-args">
                    <textarea
                      id="mcp-args"
                      value={form.argsText}
                      data-part="server-args"
                      onChange={(event) => {
                        patchForm({ argsText: event.target.value })
                      }}
                      className={`${TEXTAREA_CLASS} min-h-[72px]`}
                    />
                  </Field>
                  {/* R88: the protocol has no env record — rendered, not wired. */}
                  <Field label={t('app.mcp.form.env')} htmlFor="mcp-env">
                    <textarea
                      id="mcp-env"
                      rows={3}
                      disabled
                      placeholder="KEY1=value1"
                      data-part="server-env"
                      className={TEXTAREA_CLASS}
                    />
                  </Field>
                </>
              ) : (
                <>
                  <Field label={t('app.mcp.form.url')} htmlFor="mcp-url">
                    <input
                      id="mcp-url"
                      type="text"
                      value={form.url}
                      placeholder={
                        form.transport === 'sse' ? t('app.mcp.form.urlPlaceholderSse') : t('app.mcp.form.urlPlaceholder')
                      }
                      data-part="server-url"
                      disabled={builtin}
                      onChange={(event) => {
                        patchForm({ url: event.target.value })
                      }}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <div className="col-span-1 min-[900px]:col-span-2">
                    <Field label={t('app.mcp.form.headers')}>
                      {builtin ? null : (
                        <>
                          <McpHeadersEditor rows={form.headerRows} onChange={(rows) => patchForm({ headerRows: rows })} />
                          <p className="mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{t('app.mcp.form.headersHint')}</p>
                        </>
                      )}
                    </Field>
                  </div>
                </>
              )}

              {/* R88: runtime behaviour has no protocol fields — rendered, not wired. */}
              <div className={RUNTIME_ROW_CLASS} data-part="server-long-running">
                <span className={LABEL_CLASS}>{t('app.mcp.form.longRunning')}</span>
                <Switch disabled checked={false} aria-label={t('app.mcp.form.longRunning')} />
              </div>
              <div className={RUNTIME_ROW_CLASS} data-part="server-timeout">
                <span className={LABEL_CLASS}>{t('app.mcp.form.timeout')}</span>
                <span className="flex items-center gap-2">
                  <input
                    type="text"
                    disabled
                    placeholder="60"
                    aria-label={t('app.mcp.form.timeout')}
                    data-part="server-timeout-input"
                    className="h-8 w-24 rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <span className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">s</span>
                </span>
              </div>
            </div>
          )}
        </div>

        {tab === 'general' ? (
          <div className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-t border-[color:var(--border)] pt-3">
            {server !== null ? (
              <button
                type="button"
                data-part="server-delete"
                title={builtin ? t('app.chat.mcpApps.builtinDeleteHint') : undefined}
                onClick={remove}
                disabled={deleting || builtin}
                className={DELETE_BUTTON_CLASS}
              >
                <TrashIcon className="h-3.5 w-3.5" />
                {t('app.mcp.delete.confirm')}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              data-part="server-save"
              onClick={save}
              disabled={saving || builtin || (server !== null && !dirty)}
              className={SAVE_BUTTON_CLASS}
            >
              <SaveIcon className="h-3.5 w-3.5" />
              {t('app.mcp.form.save')}
            </button>
          </div>
        ) : null}
      </ContentColumn>
    </div>
  )
}

/** Label-left / control-right form field of the general grid. */
function Field({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor?: string
  children: ReactNode
}): ReactNode {
  return (
    <div data-part="form-field" className="flex min-w-0 flex-col gap-2">
      <label className={LABEL_CLASS} htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  )
}

function TestResultLine({ state }: { state: TestState }): ReactNode {
  const { t } = useTranslation()
  if (state.phase === 'idle') return null
  const outcome = state.phase === 'running' ? 'running' : state.phase
  const className =
    state.phase === 'success'
      ? 'text-[color:var(--success)]'
      : state.phase === 'failed'
        ? 'text-[color:var(--danger)]'
        : 'text-[color:var(--text-2)]'
  const text =
    state.phase === 'running'
      ? t('app.mcp.test.running')
      : state.phase === 'success'
        ? t('app.mcp.test.success', { latencyMs: state.latencyMs })
        : t('app.mcp.test.failed', { code: state.code })
  return (
    <p data-part="test-result" data-outcome={outcome} role="status" className={`mb-2 text-[length:var(--fs-13)] ${className}`}>
      {text}
    </p>
  )
}
