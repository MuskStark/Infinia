// Inline create card (F3.1): the 名称框 for 「新建空工作流」 and for template
// instantiation (E6 — the box prefills the template name). First tier keeps
// this an inline panel instead of a modal: the dialog host is optional chrome
// the page must not hard-require. On confirm it hands the trimmed name (and
// the template graph, when instantiating) to the page, which owns the POST.
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface CreateWorkflowCardProps {
  /** The prefilled name — the template's name when instantiating (E6). */
  initialName: string
  /** Set when the card was opened from a template shelf card. */
  templateName?: string | undefined
  busy: boolean
  onConfirm(name: string): void
  onCancel(): void
}

export function CreateWorkflowCard({
  initialName,
  templateName,
  busy,
  onConfirm,
  onCancel,
}: CreateWorkflowCardProps): ReactNode {
  const { t } = useTranslation()
  const [name, setName] = useState(initialName)
  const [nameError, setNameError] = useState(false)

  const confirm = (): void => {
    const trimmed = name.trim()
    if (trimmed === '') {
      setNameError(true)
      return
    }
    onConfirm(trimmed)
  }

  return (
    <form
      data-part="workflow-create-card"
      onSubmit={(event) => {
        event.preventDefault()
        confirm()
      }}
      className="mt-4 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-4 py-3"
    >
      <p className="text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]">
        {templateName === undefined
          ? t('app.workflow.create.title')
          : t('app.workflow.create.fromTemplate', { name: templateName })}
      </p>
      <label className="mt-2 flex items-center gap-2 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
        <span>{t('app.workflow.create.nameLabel')}</span>
        <input
          type="text"
          data-part="workflow-create-name"
          value={name}
          autoFocus
          aria-label={t('app.workflow.create.nameLabel')}
          placeholder={t('app.workflow.create.namePlaceholder')}
          onChange={(event) => {
            setName(event.target.value)
            setNameError(false)
          }}
          className="h-8 min-w-0 flex-1 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 text-[length:var(--fs-13)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        />
      </label>
      {nameError ? (
        <p data-part="workflow-create-name-error" className="mt-1 text-[length:var(--fs-12)] text-[color:var(--danger)]">
          {t('app.workflow.create.nameRequired')}
        </p>
      ) : null}
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          data-part="workflow-create-cancel"
          onClick={onCancel}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]"
        >
          {t('app.workflow.create.cancel')}
        </button>
        <button
          type="submit"
          data-part="workflow-create-confirm"
          disabled={busy}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--accent)] bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('app.workflow.create.confirm')}
        </button>
      </div>
    </form>
  )
}
