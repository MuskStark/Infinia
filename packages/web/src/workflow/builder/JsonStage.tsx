/*
 * The builder's raw-graph JSON stage (card E2): the one place JSON is
 * offered (the settings drawer's "edit JSON" switches here). The draft text
 * commits as one history step on Apply; Cancel drops it. A parse failure
 * stays inline and sends nothing.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkflowGraph } from '@infinia/v2-protocol'
import type { EditorDocumentData } from '../canvas/document.js'

const TEXT_CLASS =
  'min-h-0 w-full flex-1 resize-none rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] p-3 font-[family-name:var(--mono)] text-[length:var(--fs-13)] leading-5 text-[color:var(--text)] outline-none focus-visible:shadow-[var(--focus)]'

export interface JsonStageProps {
  doc: EditorDocumentData
  /** The parsed graph commits (the shell wraps it into one replace). */
  onApply(graph: WorkflowGraph): void
  onCancel(): void
}

export function JsonStage({ doc, onApply, onCancel }: JsonStageProps): ReactNode {
  const { t } = useTranslation()
  const [text, setText] = useState(() => JSON.stringify(doc.graph, null, 2))
  const [error, setError] = useState<{ message: string } | null>(null)

  const apply = (): void => {
    let graph: WorkflowGraph
    try {
      graph = JSON.parse(text) as WorkflowGraph
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setError({ message })
      return
    }
    setError(null)
    onApply(graph)
  }

  return (
    <div data-part="builder-json-stage" aria-label={t('app.workflow.builder.json.aria')} className="absolute inset-0 z-10 flex flex-col gap-2 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] p-3 shadow-[var(--shadow-md)]">
      <textarea
        data-part="builder-json-text"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
        }}
        aria-label={t('app.workflow.builder.json.aria')}
        spellCheck={false}
        className={TEXT_CLASS}
      />
      {error !== null ? (
        <p data-part="builder-json-error" role="alert" className="text-[length:var(--fs-13)] text-[color:var(--danger)]">
          {t('app.workflow.builder.json.error', { message: error.message })}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          data-part="builder-json-cancel"
          onClick={onCancel}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]"
        >
          {t('app.workflow.builder.json.cancel')}
        </button>
        <button
          type="button"
          data-part="builder-json-apply"
          onClick={apply}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--accent)] bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95"
        >
          {t('app.workflow.builder.json.apply')}
        </button>
      </div>
    </div>
  )
}
