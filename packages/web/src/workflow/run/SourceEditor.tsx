// JSON source editor (card F3.2, first tier of 编辑; ui-workflow R3): a
// textarea over the workflow graph. The page owns the validation pipeline —
// client `JSON.parse` first (inline error, no request), then
// `PUT /workflows/:id`, whose 422 `details.errors[]` land here as the
// diagnostic list (code + message per line) without closing the editor.
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkflowDiagnostic } from '../list/runStatus.js'

export interface SourceEditorProps {
  /** Serialized graph JSON the editor opens with. */
  initialText: string
  saving: boolean
  /** Inline client-side parse error; empty when the text is valid JSON. */
  parseError: string
  /** The 422 diagnostics from the last save attempt, if any. */
  diagnostics: WorkflowDiagnostic[]
  onSave(text: string): void
  onClose(): void
}

export function SourceEditor({
  initialText,
  saving,
  parseError,
  diagnostics,
  onSave,
  onClose,
}: SourceEditorProps): ReactNode {
  const { t } = useTranslation()
  const [text, setText] = useState(initialText)

  return (
    <section
      data-part="source-editor"
      aria-label={t('app.workflow.run.editorTitle')}
      className="mt-4 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-4 py-3"
    >
      <h3 className="text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]">
        {t('app.workflow.run.editorTitle')}
      </h3>
      <textarea
        data-part="source-editor-text"
        aria-label={t('app.workflow.run.editorTitle')}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
        }}
        rows={14}
        spellCheck={false}
        className="mt-2 w-full resize-y rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] p-3 font-[family-name:var(--mono)] text-[length:var(--fs-13)] leading-5 text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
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
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          data-part="source-editor-close"
          onClick={onClose}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]"
        >
          {t('app.common.close')}
        </button>
        <button
          type="button"
          data-part="source-editor-save"
          disabled={saving}
          onClick={() => {
            onSave(text)
          }}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--accent)] bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('app.workflow.run.save')}
        </button>
      </div>
    </section>
  )
}
