/*
 * Header key/value editor (F4.5): one row per header with a masked value
 * input. Credential values are never echoed back (F4.2 hard rule carried
 * over to MCP headers): rows that came with the server render an empty
 * password input whose placeholder reads 已设置, and keep the stored value
 * only through the save-time merge in form.ts — the plaintext never enters
 * the DOM. New rows also mask while typing, since headers routinely carry
 * bearer tokens.
 */
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'

import type { McpHeaderRow } from './form.js'

const KEY_CLASS =
  'h-8 min-w-0 flex-1 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const REMOVE_CLASS =
  'h-8 shrink-0 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ADD_CLASS =
  'mt-2 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 py-1.5 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export interface McpHeadersEditorProps {
  rows: readonly McpHeaderRow[]
  onChange: (rows: McpHeaderRow[]) => void
}

export function McpHeadersEditor({ rows, onChange }: McpHeadersEditorProps): ReactNode {
  const { t } = useTranslation()

  const setRow = (index: number, patch: Partial<McpHeaderRow>): void => {
    onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)))
  }
  const removeRow = (index: number): void => {
    onChange(rows.filter((_, at) => at !== index))
  }
  const addRow = (): void => {
    onChange([...rows, { key: '', value: '', existing: false }])
  }

  return (
    <div data-part="headers-editor">
      {rows.map((row, index) => (
        <div key={index} data-part="header-row" data-existing={row.existing ? 'true' : undefined} className="mt-2 flex items-center gap-2">
          <input
            type="text"
            value={row.key}
            placeholder={t('app.mcp.form.headerKeyPlaceholder')}
            aria-label={t('app.mcp.form.headerKeyPlaceholder')}
            data-part="header-key"
            onChange={(event) => setRow(index, { key: event.target.value })}
            className={KEY_CLASS}
          />
          <input
            type="password"
            value={row.value}
            placeholder={row.existing ? t('app.mcp.form.headerSet') : t('app.mcp.form.headerValuePlaceholder')}
            aria-label={
              row.existing
                ? `${t('app.mcp.form.headerSet')} · ${row.key}`
                : t('app.mcp.form.headerValuePlaceholder')
            }
            data-part="header-value"
            onChange={(event) => setRow(index, { value: event.target.value })}
            className={KEY_CLASS}
          />
          <button
            type="button"
            aria-label={t('app.mcp.form.headerRemove')}
            data-part="header-remove"
            onClick={() => {
              removeRow(index)
            }}
            className={REMOVE_CLASS}
          >
            ✕
          </button>
        </div>
      ))}
      <button
        type="button"
        data-part="header-add"
        onClick={addRow}
        className={ADD_CLASS}
      >
        {t('app.mcp.form.headerAdd')}
      </button>
    </div>
  )
}
