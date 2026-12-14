/*
 * F6.2 step 2 — default model. The settled provider's catalogue as a radio
 * list. Entering the step syncs it from the upstream
 * (POST /providers/:id/models/sync) — a provider that was just added only
 * has the generic catalogue of its type until then, which is not what the
 * user chose; 「同步模型」 repeats it. A failed automatic sync falls back to
 * the stored list (GET /providers/:id/models) and says why. Selection is
 * required before 下一步.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useState, type ReactNode } from 'react'
import type { Model } from '@infinia/v2-protocol'

import { useApi } from '../chat/session/api.js'
import { describeError, type SettledProvider } from './common.js'

export interface ModelStepProps {
  settled: SettledProvider
  modelId: string | null
  onModelChange(modelId: string | null): void
  onBack(): void
  onNext(): void
}

export function ModelStep({ settled, modelId, onModelChange, onBack, onNext }: ModelStepProps): ReactNode {
  const { t } = useTranslation()
  const api = useApi()
  const queryClient = useQueryClient()
  const modelsQueryKey = ['setup', 'provider-models', settled.provider.id] as const

  // The reason the automatic sync fell back; cleared by a later successful sync.
  const [autoSyncError, setAutoSyncError] = useState<unknown>(null)
  const modelsQuery = useQuery({
    queryKey: modelsQueryKey,
    queryFn: async ({ signal }) => {
      try {
        return await api.providers.syncProviderModels(settled.provider.id, undefined, { signal })
      } catch (error) {
        setAutoSyncError(error)
        return api.providers.listProviderModels(settled.provider.id, {}, { signal })
      }
    },
  })

  const sync = useMutation({
    mutationFn: ({ signal }: { signal: AbortSignal }) =>
      api.providers.syncProviderModels(settled.provider.id, undefined, { signal }),
    onSuccess: (list) => {
      // The synced catalogue replaces the cached one wholesale.
      queryClient.setQueryData(modelsQueryKey, list)
      setAutoSyncError(null)
      // A sync can remove the previously picked model — keep the draft valid.
      if (modelId !== null && !list.items.some((model) => model.id === modelId)) {
        onModelChange(null)
      }
    },
  })

  const models: Model[] = modelsQuery.data?.items ?? []
  const loadFailed = modelsQuery.isError
  const syncError = sync.error ?? (sync.isSuccess ? null : autoSyncError)

  return (
    <section data-part="setup-step-model" className="flex flex-col gap-4">
      <div>
        <h2 className="text-[length:var(--fs-15)] font-semibold">{t('app.setup.model.title')}</h2>
        <p className="mt-1 text-[length:var(--fs-13)] text-[color:var(--text-2)]">{t('app.setup.model.hint')}</p>
      </div>

      {loadFailed ? (
        <p className="text-[length:var(--fs-13)] text-[color:var(--danger)]" data-part="setup-models-failed">
          {t('app.setup.model.loadFailed', { message: describeError(modelsQuery.error) })}
        </p>
      ) : modelsQuery.isPending ? (
        <p className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {t('app.setup.provider.existing.loading')}
        </p>
      ) : models.length === 0 ? (
        <p className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">{t('app.setup.model.empty')}</p>
      ) : (
        <div role="radiogroup" aria-label={t('app.setup.model.title')} className="flex flex-col gap-2">
          {models.map((model) => (
            <label
              key={model.id}
              className="flex cursor-pointer items-center gap-2 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--bg)] px-3 py-2 text-[length:var(--fs-13)]"
              data-part="setup-model"
              data-model-id={model.id}
            >
              <input
                type="radio"
                name="setup-model"
                value={model.id}
                checked={modelId === model.id}
                onChange={() => onModelChange(model.id)}
              />
              <span className="font-medium">{model.label}</span>
              <span className="text-[color:var(--text-3)]">{t('app.setup.model.contextWindow', { tokens: model.contextWindow })}</span>
            </label>
          ))}
        </div>
      )}

      {syncError !== null ? (
        <p className="text-[length:var(--fs-13)] text-[color:var(--danger)]" data-part="setup-models-sync-failed">
          {t('app.setup.model.loadFailed', { message: describeError(syncError) })}
        </p>
      ) : null}

      <div className="flex items-center justify-between">
        <button
          type="button"
          data-part="setup-back"
          onClick={onBack}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border)] px-4 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-muted)]"
        >
          {t('app.setup.back')}
        </button>
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-part="setup-sync"
            disabled={sync.isPending}
            onClick={() => sync.mutate({ signal: new AbortController().signal })}
            className="h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border)] px-4 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-muted)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sync.isPending ? t('app.setup.model.syncing') : t('app.setup.model.sync')}
          </button>
          <button
            type="button"
            data-part="setup-next"
            disabled={modelId === null}
            onClick={onNext}
            className="h-8 cursor-pointer rounded-[var(--r-sm)] bg-[color:var(--bg-inverse)] px-4 text-[length:var(--fs-13)] font-medium text-[color:var(--bg)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('app.setup.provider.next')}
          </button>
        </div>
      </div>
    </section>
  )
}
