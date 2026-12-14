/*
 * The JSON side of the editor's two views (card W4, ui-workflow R15): a
 * textarea over the same document the canvas renders. Typing here creates no
 * history step — the submission (保存, or switching back to the canvas)
 * parses the text and commits it as one step (R20), a parse failure shows
 * inline and keeps the text (R3). The data-parts match the first-tier source
 * editor so the acceptance coverage keeps working through this view.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkflowDiagnostic } from '../list/runStatus.js'

export interface JsonViewProps {
  value: string
  onChange(text: string): void
  /** Inline client-side parse error; empty when the text is valid JSON. */
  parseError: string
  /** The 422 diagnostics from the last save attempt, if any. */
  diagnostics: WorkflowDiagnostic[]
}

export function JsonView({ value, onChange, parseError, diagnostics }: JsonViewProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      data-part="json-view"
      aria-label={t('app.workflow.run.editorTitle')}
      className="flex h-full min-h-0 flex-1 flex-col rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg-subtle)] p-3"
    >
      <h3 className="text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]">
        {t('app.workflow.run.editorTitle')}
      </h3>
      <textarea
        data-part="source-editor-text"
        aria-label={t('app.workflow.run.editorTitle')}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
        spellCheck={false}
        className="mt-2 min-h-0 w-full flex-1 resize-none rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] p-3 font-[family-name:var(--mono)] text-[length:var(--fs-13)] leading-5 text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      />
      {parseError !== '' ? (
        <p data-part="source-editor-parse-error" className="mt-1.5 text-[length:var(--fs-12)] text-[color:var(--danger)]">
          {parseError}
        </p>
      ) : null}
      {diagnostics.length > 0 ? (
        <ul data-part="source-editor-diagnostics" className="mt-1.5 flex flex-col gap-0.5">
          {diagnostics.map((item, index) => (
            <li
              key={`${item.code}-${index}`}
              data-code={item.code}
              className="font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--danger)]"
            >
              {item.message === '' ? item.code : `${item.code}：${item.message}`}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
