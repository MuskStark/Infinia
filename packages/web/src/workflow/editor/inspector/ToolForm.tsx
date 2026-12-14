/*
 * Tool-node form (card W4, ui-workflow R18): the tool dropdown (the MCP
 * catalog, object-input tools), the parameter table — name (from the tool
 * schema's properties when the catalog can see them, free text otherwise)
 * with a value field that may carry `{{ … }}` templates and an 插入引用 menu
 * (run input + upstream outputs, inserted at the caret) — plus the timeout
 * and the failure policy. Non-string values parse as JSON with an inline
 * error on failure. Each control commits once on blur / Enter / change (R20).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { JsonValue, WorkflowGraphNode } from '@infinia/v2-protocol'

import type { NodePatch } from '../../canvas/operations.js'

import type { ToolCatalogEntry } from '../useToolCatalog.js'
import { schemaProperties } from '../useToolCatalog.js'
import type { UpstreamRef } from '../upstream.js'
import { CommittedInput } from './draft.js'
import { InsertReference } from './InsertReference.js'

export interface ToolFormProps {
  node: Extract<WorkflowGraphNode, { type: 'tool' }>
  upstream: UpstreamRef[]
  catalog: ToolCatalogEntry[]
  /** Non-note node ids other than this node — the `goto` candidates. */
  gotoCandidates: string[]
  onCommit(patch: NodePatch): void
}

const LABEL_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const CONTROL_CLASS =
  'w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 py-1 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const SEGMENT_CLASS =
  'cursor-pointer rounded-[var(--r-sm)] border bg-[color:var(--bg)] px-2 py-1 text-[length:var(--fs-12)] transition-colors ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ERROR_CLASS = 'mt-0.5 text-[length:var(--fs-12)] text-[color:var(--danger)]'

/**
 * The value semantics (R18): a value that looks like JSON parses as JSON
 * (non-string values are typed); anything else is the literal string.
 */
export function parseParamValue(text: string): { ok: true; value: JsonValue } | { ok: false } {
  const trimmed = text.trim()
  if (trimmed === '') return { ok: true, value: '' }
  const looksJson =
    /^[{["\d-]/.test(trimmed) || trimmed === 'true' || trimmed === 'false' || trimmed === 'null'
  if (!looksJson) return { ok: true, value: text }
  try {
    return { ok: true, value: JSON.parse(trimmed) as JsonValue }
  } catch {
    return { ok: false }
  }
}

/** The text a value field shows for the stored value. */
function displayValue(value: JsonValue): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
}

export function ToolForm({ node, upstream, catalog, gotoCandidates, onCommit }: ToolFormProps): ReactNode {
  const { t } = useTranslation()
  const entry = useMemo(() => catalog.find((item) => item.name === node.tool), [catalog, node.tool])
  const properties = schemaProperties(entry)
  const entries = Object.entries(node.params)
  const gotoOptions =
    typeof node.onFailure === 'object' && !gotoCandidates.includes(node.onFailure.goto)
      ? [node.onFailure.goto, ...gotoCandidates]
      : gotoCandidates

  const setParams = (next: Record<string, JsonValue>): void => {
    onCommit({ params: next })
  }

  return (
    <div data-part="inspector-tool-form" className="flex flex-col gap-2.5">
      <label className="block">
        <span className={LABEL_CLASS}>{t('app.workflow.editor.tool.pick')}</span>
        <select
          aria-label={t('app.workflow.editor.tool.pick')}
          data-part="tool-select"
          value={node.tool}
          onChange={(event) => {
            onCommit({ tool: event.target.value })
          }}
          className={`${CONTROL_CLASS} mt-0.5 cursor-pointer`}
        >
          <option value="">{t('app.workflow.editor.tool.choose')}</option>
          {catalog.map((item) => (
            <option key={item.name} value={item.name}>
              {item.name}
            </option>
          ))}
          {node.tool !== '' && entry === undefined ? <option value={node.tool}>{node.tool}</option> : null}
        </select>
      </label>

      <div>
        <p className={LABEL_CLASS}>{t('app.workflow.editor.tool.params')}</p>
        {entries.map(([key, value], index) => (
          <ParamRow
            key={`${key}-${index}`}
            paramKey={key}
            value={value}
            properties={properties}
            upstream={upstream}
            onKey={(next) => {
              const nextParams: Record<string, JsonValue> = {}
              for (const [currentKey, current] of entries) {
                nextParams[currentKey === key ? next : currentKey] = current
              }
              setParams(nextParams)
            }}
            onValue={(next) => {
              setParams(Object.fromEntries(entries.map(([k, v]) => [k, k === key ? next : v])))
            }}
            onRemove={() => {
              setParams(Object.fromEntries(entries.filter(([k]) => k !== key)))
            }}
            index={index}
          />
        ))}
        <button
          type="button"
          data-part="tool-param-add"
          onClick={() => {
            let name = 'param'
            let n = entries.length + 1
            while (entries.some(([k]) => k === name)) {
              n += 1
              name = `param${String(n)}`
            }
            setParams({ ...node.params, [name]: '' })
          }}
          className="mt-1.5 h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 text-[length:var(--fs-12)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]"
        >
          {t('app.workflow.editor.tool.param.add')}
        </button>
      </div>

      <label className="block">
        <span className={LABEL_CLASS}>{t('app.workflow.editor.tool.timeout')}</span>
        <CommittedInput
          className={`${CONTROL_CLASS} mt-0.5`}
          aria-label={t('app.workflow.editor.tool.timeout')}
          placeholder={t('app.workflow.editor.tool.timeoutPlaceholder')}
          value={node.timeoutMs === undefined ? '' : String(node.timeoutMs)}
          onCommit={(text) => {
            const trimmed = text.trim()
            if (trimmed === '') return // 缺省 120000 — nothing to write.
            const parsed = Number(trimmed)
            if (Number.isFinite(parsed) && parsed > 0) onCommit({ timeoutMs: parsed })
          }}
        />
      </label>

      <div>
        <p className={LABEL_CLASS}>{t('app.workflow.editor.tool.onFailure')}</p>
        <div role="radiogroup" aria-label={t('app.workflow.editor.tool.onFailure')} className="mt-0.5 flex gap-1">
          {(['stop', 'continue', 'goto'] as const).map((choice) => {
            const active =
              choice === 'goto'
                ? typeof node.onFailure === 'object'
                : node.onFailure === choice || (choice === 'stop' && node.onFailure === undefined)
            const gotoUnavailable = choice === 'goto' && gotoCandidates.length === 0
            return (
              <button
                key={choice}
                type="button"
                role="radio"
                aria-checked={active}
                data-part="tool-onfailure"
                data-policy={choice}
                disabled={gotoUnavailable}
                onClick={() => {
                  if (choice === 'goto') {
                    const target = gotoCandidates[0]
                    if (target !== undefined) onCommit({ onFailure: { goto: target } })
                    return
                  }
                  onCommit({ onFailure: choice })
                }}
                className={
                  SEGMENT_CLASS +
                  (active
                    ? ' border-[color:var(--border-strong)] bg-[color:var(--bg-muted)] font-medium text-[color:var(--text)]'
                    : ' border-[color:var(--border)] text-[color:var(--text-2)]') +
                  (gotoUnavailable ? ' cursor-not-allowed opacity-50' : '')
                }
              >
                {t(`app.workflow.editor.tool.onFailure.${choice}`)}
              </button>
            )
          })}
        </div>
        {typeof node.onFailure === 'object' ? (
          <label className="mt-1.5 block">
            <span className={LABEL_CLASS}>{t('app.workflow.editor.tool.gotoNode')}</span>
            <select
              aria-label={t('app.workflow.editor.tool.gotoNode')}
              data-part="tool-goto-select"
              value={node.onFailure.goto}
              onChange={(event) => {
                onCommit({ onFailure: { goto: event.target.value } })
              }}
              className={`${CONTROL_CLASS} mt-0.5 cursor-pointer`}
            >
              {gotoOptions.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {candidate}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </div>
  )
}

/**
 * One parameter row: the name control (a Select of the tool schema's
 * properties when known, a free-text field otherwise), the value field with
 * its 插入引用 menu, and the remove button. The value draft parses as JSON
 * when it looks like JSON; a parse failure shows inline and blocks the
 * commit (R18).
 */
function ParamRow({
  paramKey,
  value,
  properties,
  upstream,
  onKey,
  onValue,
  onRemove,
  index,
}: {
  paramKey: string
  value: JsonValue
  properties: string[] | null
  upstream: UpstreamRef[]
  onKey(next: string): void
  onValue(next: JsonValue): void
  onRemove(): void
  index: number
}): ReactNode {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(displayValue(value))
  const [error, setError] = useState(false)
  const [lastSeen, setLastSeen] = useState(value)
  if (value !== lastSeen) {
    setLastSeen(value)
    setDraft(displayValue(value))
    setError(false)
  }

  // Receives the committed text (blur / Enter / an 插入引用 insertion) so an
  // insertion never races the draft state (R18 inserts at the caret).
  const commitText = (text: string): void => {
    const parsed = parseParamValue(text)
    if (!parsed.ok) {
      setError(true)
      return
    }
    setError(false)
    if (JSON.stringify(parsed.value) !== JSON.stringify(value)) onValue(parsed.value)
  }

  return (
    <div data-part="tool-param-row" className="mt-1.5 flex flex-col gap-0.5">
      <div className="flex items-center gap-1.5">
        {properties !== null && properties.length > 0 ? (
          <select
            aria-label={`${t('app.workflow.editor.tool.param.name')} ${index + 1}`}
            value={paramKey}
            onChange={(event) => {
              onKey(event.target.value)
            }}
            className={`${CONTROL_CLASS} min-w-0 flex-1 cursor-pointer font-[family-name:var(--mono)]`}
          >
            {!properties.includes(paramKey) ? <option value={paramKey}>{paramKey}</option> : null}
            {properties.map((property) => (
              <option key={property} value={property}>
                {property}
              </option>
            ))}
          </select>
        ) : (
          <CommittedInput
            className={`${CONTROL_CLASS} min-w-0 flex-1 font-[family-name:var(--mono)]`}
            aria-label={`${t('app.workflow.editor.tool.param.name')} ${index + 1}`}
            value={paramKey}
            onCommit={onKey}
          />
        )}
        <button
          type="button"
          aria-label={`${t('app.workflow.editor.tool.param.remove')} ${index + 1}`}
          onClick={onRemove}
          className={SMALL_BUTTON}
        >
          ✕
        </button>
      </div>
      <div className="flex items-center gap-1.5">
        <CommittedInput
          className={`${CONTROL_CLASS} min-w-0 flex-1 font-[family-name:var(--mono)]`}
          aria-label={`${t('app.workflow.editor.tool.param.value')} ${index + 1}`}
          value={draft}
          onCommit={commitText}
        />
        <InsertReference
          refs={upstream}
          onInsert={(template) => {
            // Insert at the end of the current value text; the field commits
            // the spliced value itself (one step per insertion, R20).
            const next = draft + template
            setDraft(next)
            commitText(next)
          }}
        />
      </div>
      {error ? (
        <p role="alert" className={ERROR_CLASS}>
          {t('app.workflow.editor.tool.jsonInvalid')}
        </p>
      ) : null}
    </div>
  )
}

const SMALL_BUTTON =
  'h-6 shrink-0 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'
