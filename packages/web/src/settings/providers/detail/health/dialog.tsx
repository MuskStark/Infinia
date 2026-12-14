// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/ModelList/ModelCheckDialog.tsx` (504 → trimmed, R69):
// the two-view single/all switch became one all-models list — the model
// combobox, key-scope segmented control, concurrency/timeout inputs and the
// per-key result panel were dropped (single key, fixed concurrency 3 and
// the server's own 30 s cap, specs/web R69); the error-detail popup became
// an inline muted line; heroui/lucide classes were remapped to design/ui-v1
// tokens; data flows through the injected Api (the shared health hook) and
// results survive close (they live above this dialog, in page memory).
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Model } from '@infinia/v2-protocol'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@infinia/v2-ui'

import { ACTION_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '../../../controls.js'
import { formatLatencyMs } from './helpers.js'
import { ModelHealthDot } from './status.js'
import type { ModelHealthController } from './use-health-check.js'

export interface ModelCheckDialogProps {
  open: boolean
  onClose(): void
  /** Every synced model — one row each, whatever its state. */
  models: readonly Model[]
  /** The shared page-session controller (results persist across closes). */
  health: ModelHealthController
}

const ROW_CLASS = 'flex min-w-0 items-center gap-2.5 px-3 py-1.5 text-[length:var(--fs-13)]'
const BODY_CLASS = 'flex max-h-[60vh] flex-col gap-1 overflow-y-auto'
const ERROR_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'
const LATENCY_CLASS = 'shrink-0 font-mono text-[length:var(--fs-12)] text-[color:var(--text-2)]'
const ID_CLASS = 'font-mono text-[length:var(--fs-12)] text-[color:var(--text-3)]'
const FOOTER_ROW_CLASS = 'flex items-center gap-2'
const PROGRESS_CLASS = 'mr-auto font-mono text-[length:var(--fs-12)] text-[color:var(--text-3)]'

/**
 * The 检查模型 dialog (specs/web R69, card C10): one row per synced model
 * with the shared status dot, latency (`ok`) or the raw failure reason
 * (`error`), 检查全部/停止 with the live `{{done}} / {{total}}` progress,
 * and plain 关闭 — closing keeps the results (they live in the page-session
 * hook, never persisted).
 */
export function ModelCheckDialog({ open, onClose, models, health }: ModelCheckDialogProps): ReactNode {
  const { t } = useTranslation()
  const running = health.isRunning

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent data-part="model-check-dialog" className="max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{t('app.providers.health.title')}</DialogTitle>
        </DialogHeader>
        <div className={BODY_CLASS} data-part="model-check-body">
          {models.map((model) => {
            const view = health.resultOf(model.id)
            return (
              <div key={model.id} data-part="model-check-row" data-model={model.id} className={ROW_CLASS}>
                <ModelHealthDot view={view} modelName={model.label} />
                <span className="min-w-0 flex-1 truncate text-[color:var(--text)]" title={model.label}>
                  {model.label}
                </span>
                <span className={ID_CLASS}>{model.id}</span>
                {view?.status === 'ok' ? (
                  <span data-part="model-check-latency" className={LATENCY_CLASS}>
                    {formatLatencyMs(view.latencyMs ?? 0)}
                  </span>
                ) : null}
                {view?.status === 'error' ? (
                  <span data-part="model-check-error" className={`${ERROR_CLASS} min-w-0 flex-1 truncate`} title={view.errorText}>
                    {view.errorText}
                  </span>
                ) : null}
                {view?.status === 'checking' ? (
                  <span className={`${ERROR_CLASS} shrink-0`}>{t('app.providers.health.checking')}</span>
                ) : null}
              </div>
            )
          })}
        </div>
        <DialogFooter>
          <div className={FOOTER_ROW_CLASS}>
            {running ? (
              <span data-part="model-check-progress" className={PROGRESS_CLASS}>
                {t('app.providers.health.progress', { done: health.progress.done, total: health.progress.total })}
              </span>
            ) : null}
            <button
              type="button"
              data-part="model-check-all"
              disabled={running || models.length === 0}
              onClick={() => {
                health.checkAll(models.map((model) => model.id))
              }}
              className={running ? ACTION_BUTTON_CLASS : PRIMARY_BUTTON_CLASS}
            >
              {t('app.providers.health.checkAll')}
            </button>
            {running ? (
              <button
                type="button"
                data-part="model-check-stop"
                onClick={health.stop}
                className={ACTION_BUTTON_CLASS}
              >
                {t('app.providers.health.stop')}
              </button>
            ) : null}
            <button type="button" data-part="model-check-close" onClick={onClose} className={ACTION_BUTTON_CLASS}>
              {t('app.providers.health.close')}
            </button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
