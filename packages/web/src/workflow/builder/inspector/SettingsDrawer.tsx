/*
 * The workflow settings panel body (card E3): the workflow name, the
 * description (3 rows), the "{n} nodes · saved {time}" row, an Advanced
 * collapsible holding "Edit the graph as JSON", the primary Save workflow
 * (disabled when clean or saving) and the danger zone's Delete workflow with
 * a confirm dialog naming the workflow. Name/description edits commit once
 * each through onApplyDoc (one history step).
 */
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDialog } from '@infinia/v2-ui'

import type { SettingsDrawerProps } from '../contracts.js'
import { formatLocalShortTime } from '../../schedule/summary.js'

import { CommittedInput, CommittedTextarea, CONTROL_CLASS, LABEL_CLASS } from './draft.js'
import { CollapsibleSection } from './CollapsibleSection.js'

const DANGER_BUTTON_CLASS =
  'h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--danger)] bg-[color:var(--bg)] px-2 ' +
  'text-[length:var(--fs-13)] text-[color:var(--danger)] hover:bg-[color:var(--danger-soft)]'

export default function SettingsDrawer({
  workflow,
  doc,
  dirty,
  saving,
  onApplyDoc,
  onSave,
  onDeleteWorkflow,
  onEditJson,
}: SettingsDrawerProps): ReactNode {
  const { t, i18n } = useTranslation()
  const dialog = useDialog()
  const savedAt =
    workflow.updatedAt !== undefined && workflow.updatedAt !== ''
      ? formatLocalShortTime(workflow.updatedAt, (key) => t(key), i18n.language)
      : '—'

  const confirmDelete = (): void => {
    void dialog
      .confirm({
        title: t('app.workflow.builder.settings.deleteTitle'),
        message: t('app.workflow.builder.settings.deleteMessage', { name: doc.name }),
        confirmLabel: t('app.workflow.builder.settings.deleteConfirm'),
        cancelLabel: t('app.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (confirmed) onDeleteWorkflow()
      })
  }

  return (
    <div data-part="settings-drawer" className="flex flex-col gap-3">
      <label className="block">
        <span className={LABEL_CLASS}>{t('app.workflow.builder.settings.name')}</span>
        <CommittedInput
          className={`${CONTROL_CLASS} mt-0.5`}
          aria-label={t('app.workflow.builder.settings.name')}
          value={doc.name}
          onCommit={(next) => {
            onApplyDoc({ ...doc, name: next })
          }}
        />
      </label>

      <label className="block">
        <span className={LABEL_CLASS}>{t('app.workflow.builder.settings.description')}</span>
        <CommittedTextarea
          className={`${CONTROL_CLASS} mt-0.5`}
          aria-label={t('app.workflow.builder.settings.description')}
          placeholder={t('app.workflow.builder.settings.descriptionPlaceholder')}
          rows={3}
          value={doc.description ?? ''}
          onCommit={(next) => {
            if (next === '') {
              const { description: _dropped, ...rest } = doc
              onApplyDoc(rest)
              return
            }
            onApplyDoc({ ...doc, description: next })
          }}
        />
      </label>

      <p className="text-[length:var(--fs-12)] text-[color:var(--text-3)]" data-part="settings-meta" data-testid="settings-meta">
        {t('app.workflow.builder.settings.meta', { n: doc.graph.nodes.length, time: savedAt })}
      </p>

      <CollapsibleSection title={t('app.workflow.builder.settings.advanced')}>
        <button
          type="button"
          data-part="edit-json"
          data-testid="edit-json"
          onClick={onEditJson}
          className="h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]"
        >
          {t('app.workflow.builder.settings.editJson')}
        </button>
      </CollapsibleSection>

      <button
        type="button"
        data-part="save-workflow"
        data-testid="save-workflow"
        disabled={!dirty || saving}
        onClick={onSave}
        className={
          'h-8 rounded-[var(--r-sm)] px-3 text-[length:var(--fs-13)] font-medium ' +
          (!dirty || saving
            ? 'cursor-not-allowed border border-[color:var(--border)] bg-[color:var(--bg-muted)] text-[color:var(--text-3)]'
            : 'cursor-pointer bg-[color:var(--accent)] text-[color:#231803] hover:opacity-90')
        }
      >
        {saving ? t('app.workflow.builder.settings.saving') : t('app.workflow.builder.settings.save')}
      </button>

      <div
        data-part="danger-zone"
        className="flex flex-col gap-1.5 rounded-[var(--r-md)] border border-[color:var(--danger)] p-2"
      >
        <p className="text-[length:var(--fs-12)] font-medium text-[color:var(--danger)]">
          {t('app.workflow.builder.settings.danger')}
        </p>
        <button type="button" data-part="delete-workflow" data-testid="delete-workflow" onClick={confirmDelete} className={DANGER_BUTTON_CLASS}>
          {t('app.workflow.builder.settings.delete')}
        </button>
      </div>
    </div>
  )
}
