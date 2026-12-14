/*
 * F6.2 step 1 — provider. Two ways forward, mirroring the firstrun mockup
 * (the ui-v1 mockup (archived outside the repository), with the protocol's three
 * provider types in place of the mockup's preset brands): pick an existing
 * provider from GET /providers, or fill the add form (providerType tile +
 * name + baseUrl + apiKey). 「测试连接」 runs POST /providers/:id/test and
 * shows the three states: testing / ok with latency / failed with error.
 * Testing a form entry creates the provider first (POST /providers); a
 * created provider is remembered, so a retry does not duplicate, and form
 * edits made after creation are PATCHed back before the next test.
 */
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useState, type ReactNode } from 'react'
import type { Provider, ProviderType } from '@infinia/v2-protocol'

import { useApi } from '../chat/session/api.js'
import {
  createBodyFromForm,
  describeError,
  updateBodyFromForm,
  type ProviderForm,
  type SettledProvider,
} from './common.js'

export const PROVIDER_TYPES: readonly ProviderType[] = ['openai-compatible', 'anthropic', 'gemini']

type TestState =
  | { phase: 'idle' }
  | { phase: 'testing' }
  | { phase: 'ok'; latencyMs: number }
  | { phase: 'failed'; message: string }

export interface ProviderStepProps {
  form: ProviderForm
  onFormChange(form: ProviderForm): void
  settled: SettledProvider | null
  onSettled(settled: SettledProvider | null): void
  onNext(): void
}

const FIELD_CLASS =
  'h-9 w-full rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] px-3 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const TILE_CLASS =
  'flex h-11 cursor-pointer items-center gap-2 rounded-[10px] border px-3 text-[length:var(--fs-13)] transition-colors'

export function ProviderStep({
  form,
  onFormChange,
  settled,
  onSettled,
  onNext,
}: ProviderStepProps): ReactNode {
  const { t } = useTranslation()
  const api = useApi()
  const providersQuery = useQuery({
    queryKey: ['setup', 'providers'],
    queryFn: ({ signal }) => api.providers.listProviders({}, { signal }),
  })
  const [test, setTest] = useState<TestState>({ phase: 'idle' })
  const [saving, setSaving] = useState(false)

  const existing = providersQuery.data?.items ?? []
  const settledId = settled?.provider.id ?? null

  const pickExisting = (provider: Provider): void => {
    onSettled({ provider, source: 'existing' })
    setTest({ phase: 'idle' })
  }

  /** Editing the form switches to add mode: any selection is dropped. */
  const editForm = (patch: Partial<ProviderForm>): void => {
    onFormChange({ ...form, ...patch })
    if (settled?.source === 'existing') onSettled(null)
  }

  const runTest = async (): Promise<void> => {
    setTest({ phase: 'testing' })
    try {
      let target: Provider
      if (settled === null) {
        target = await api.providers.createProvider(createBodyFromForm(form))
        onSettled({ provider: target, source: 'created' })
      } else {
        target = settled.provider
        // The form is the truth for a created provider: sync edits back.
        if (settled.source === 'created') {
          target = await api.providers.updateProvider(target.id, updateBodyFromForm(form))
          onSettled({ provider: target, source: 'created' })
        }
      }
      const result = await api.providers.testProvider(target.id)
      setTest(
        result.ok
          ? { phase: 'ok', latencyMs: result.latencyMs ?? 0 }
          : { phase: 'failed', message: result.error?.message ?? t('app.setup.provider.test.failedFallback') },
      )
    } catch (error) {
      setTest({ phase: 'failed', message: describeError(error) })
    }
  }

  const addMode = settled === null
  const canTest = addMode ? form.name.trim() !== '' : true
  const canNext = settled !== null

  return (
    <section data-part="setup-step-provider" className="flex flex-col gap-4">
      <div>
        <h2 className="mb-2 text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]">
          {t('app.setup.provider.existing')}
        </h2>
        {providersQuery.isPending ? (
          <p className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.setup.provider.existing.loading')}
          </p>
        ) : existing.length === 0 ? (
          <p className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.setup.provider.existing.empty')}
          </p>
        ) : (
          <div role="radiogroup" aria-label={t('app.setup.provider.existing')} className="flex flex-col gap-2">
            {existing.map((provider) => (
              <label
                key={provider.id}
                className="flex cursor-pointer items-center gap-2 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--bg)] px-3 py-2 text-[length:var(--fs-13)]"
                data-part="setup-existing-provider"
                data-provider-id={provider.id}
              >
                <input
                  type="radio"
                  name="setup-existing-provider"
                  value={provider.id}
                  checked={settledId === provider.id}
                  onChange={() => pickExisting(provider)}
                />
                <span className="font-medium">{provider.name}</span>
                <span className="text-[color:var(--text-3)]">{provider.providerType}</span>
                {provider.hasApiKey ? null : (
                  <span className="text-[color:var(--text-3)]">{t('app.setup.provider.noKey')}</span>
                )}
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-[color:var(--border)] pt-4">
        <h2 className="mb-2 text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]">
          {t('app.setup.provider.addTitle')}
        </h2>
        <fieldset className="mb-3">
          <legend className="mb-1.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
            {t('app.setup.provider.type')}
          </legend>
          <div role="radiogroup" aria-label={t('app.setup.provider.type')} className="grid grid-cols-3 gap-2">
            {PROVIDER_TYPES.map((providerType) => (
              <label
                key={providerType}
                className={`${TILE_CLASS} ${
                  form.providerType === providerType
                    ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
                    : 'border-[color:var(--border)] bg-[color:var(--bg)]'
                }`}
                data-part="setup-provider-type"
                data-provider-type={providerType}
              >
                <input
                  type="radio"
                  name="setup-provider-type"
                  value={providerType}
                  checked={form.providerType === providerType}
                  onChange={() => editForm({ providerType })}
                />
                <span>{t(`app.setup.provider.type.${providerType}` as const)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mb-3">
          <label className="mb-1.5 block text-[length:var(--fs-12)] text-[color:var(--text-3)]" htmlFor="setup-provider-name">
            {t('app.setup.provider.name')}
          </label>
          <input
            id="setup-provider-name"
            className={FIELD_CLASS}
            value={form.name}
            placeholder={t('app.setup.provider.namePlaceholder')}
            onChange={(event) => editForm({ name: event.target.value })}
          />
        </div>
        <div className="mb-3">
          <label className="mb-1.5 block text-[length:var(--fs-12)] text-[color:var(--text-3)]" htmlFor="setup-provider-base-url">
            {t('app.setup.provider.baseUrl')}
          </label>
          <input
            id="setup-provider-base-url"
            className={FIELD_CLASS}
            value={form.baseUrl}
            placeholder={t('app.setup.provider.baseUrlPlaceholder')}
            onChange={(event) => editForm({ baseUrl: event.target.value })}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[length:var(--fs-12)] text-[color:var(--text-3)]" htmlFor="setup-provider-api-key">
            {t('app.setup.provider.apiKey')}
          </label>
          <input
            id="setup-provider-api-key"
            type="password"
            className={FIELD_CLASS}
            value={form.apiKey}
            placeholder={t('app.setup.provider.apiKeyPlaceholder')}
            onChange={(event) => editForm({ apiKey: event.target.value })}
          />
        </div>
      </div>

      <div aria-live="polite" data-part="setup-test-result">
        {test.phase === 'testing' ? (
          <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">
            {t('app.setup.provider.test.testing')}
          </p>
        ) : test.phase === 'ok' ? (
          <p className="text-[length:var(--fs-13)] text-[color:var(--success)]" data-part="setup-test-ok">
            {t('app.setup.provider.test.ok', { latency: test.latencyMs })}
          </p>
        ) : test.phase === 'failed' ? (
          <p className="text-[length:var(--fs-13)] text-[color:var(--danger)]" data-part="setup-test-failed">
            {t('app.setup.provider.test.failed', { message: test.message })}
          </p>
        ) : settled?.source === 'created' ? (
          <p className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.setup.provider.added', { name: settled.provider.name })}
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-end gap-3">
        <button
          type="button"
          data-part="setup-test"
          disabled={!canTest || test.phase === 'testing'}
          onClick={() => {
            setSaving(true)
            void runTest().finally(() => {
              setSaving(false)
            })
          }}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] bg-[color:var(--accent)] px-4 text-[length:var(--fs-13)] font-medium text-[color:var(--bg)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('app.setup.provider.test')}
        </button>
        <button
          type="button"
          data-part="setup-next"
          disabled={!canNext || saving}
          onClick={onNext}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] bg-[color:var(--bg-inverse)] px-4 text-[length:var(--fs-13)] font-medium text-[color:var(--bg)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('app.setup.provider.next')}
        </button>
      </div>
    </section>
  )
}
