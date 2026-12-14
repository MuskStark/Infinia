/*
 * Provider connection test (specs/web/SPEC.md R15, R77〔2026-12-05 补, card
 * U3〕): the 检测 link-button runs the existing `POST /providers/:id/test`
 * (R24: always 200, the verdict is `ok`) and its result renders in the
 * region below the key row (aria-live). U3 moved the entry out of the old
 * actions row into the key row's trailing slot (the 同步模型 button re-homed
 * to the model-section header, R78) and renamed it 检测. Success shows the
 * localized 连接成功 heading plus a muted detail line with the latency and
 * the number of models found — `TestResult` carries no model information,
 * so the count comes from a follow-up `GET /providers/:id/models` that also
 * refreshes the synced list; when that read fails the detail degrades to
 * latency only. Failure shows the 连接失败 heading plus the server's English
 * developer message as-is in a muted line (never translated or rewritten).
 * R69〔2026-12-05 补, card C10〕: when the pane passes a first-enabled model
 * id, a successful test additionally starts that model's health check
 * through the shared hook and appends its live segment (检查中… / latency /
 * failure reason) to the detail line; without those props the behaviour is
 * unchanged.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { Api } from '@infinia/v2-client'

import { describeError } from '../../setup/common.js'
import { providerModelsQueryKey } from './queries.js'
import type { ModelHealthView } from './detail/health/types.js'

export interface UseConnectionTestParams {
  /** The provider under test. */
  providerId: string
  /** Api seam; `null` disables the button. */
  api: Api | null
  /** R69: the first enabled model; a successful test piggybacks its check. */
  firstModelId?: string | undefined
  /** R69: starts the shared health check for `firstModelId`. */
  onCheckModel?: ((modelId: string) => void) | undefined
  /** R69: the piggybacked model's current view (drives the detail segment). */
  modelResult?: ModelHealthView | undefined
}

type TestState =
  | { phase: 'idle' }
  | { phase: 'testing' }
  | { phase: 'ok'; latencyMs: number; count: number | null }
  | { phase: 'failed'; message: string }

/** The probe state + runner shared by the 检测 button and its result region. */
export function useConnectionTest({
  providerId,
  api,
  firstModelId,
  onCheckModel,
  modelResult,
}: UseConnectionTestParams): {
  testing: boolean
  run(): void
  result: ReactNode
} {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [test, setTest] = useState<TestState>({ phase: 'idle' })

  const run = (): void => {
    if (api === null || test.phase === 'testing') return
    setTest({ phase: 'testing' })
    api.providers
      .testProvider(providerId)
      .then(async (result) => {
        if (!result.ok) {
          // R24: the failure verdict rides a 200; the message is the
          // server's own developer text (missing → the localized fallback).
          setTest({
            phase: 'failed',
            message: result.error?.message ?? t('app.setup.provider.test.failedFallback'),
          })
          return
        }
        // R69: a successful test additionally checks the first enabled
        // model through the shared hook (same state the rows render).
        if (firstModelId !== undefined && onCheckModel !== undefined) onCheckModel(firstModelId)
        // The model count comes from the synced list; this read doubles as
        // a cache refresh, and failing it only hides the count.
        let count: number | null = null
        try {
          const list = await api.providers.listProviderModels(providerId)
          count = list.items.length
          queryClient.setQueryData(providerModelsQueryKey(providerId), list)
        } catch {
          count = null
        }
        setTest({ phase: 'ok', latencyMs: result.latencyMs ?? 0, count })
      })
      .catch((error: unknown) => {
        setTest({ phase: 'failed', message: describeError(error) })
      })
  }

  // R69: the piggybacked model's live segment.
  const modelSegment =
    firstModelId !== undefined && modelResult !== undefined && test.phase === 'ok' ? (
      <p data-part="provider-test-model" className="mt-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
        {modelResult.status === 'checking'
          ? t('app.providers.test.okModelChecking', { model: firstModelId })
          : modelResult.status === 'ok'
            ? t('app.providers.test.okModel', { model: firstModelId, latency: modelResult.latencyMs ?? 0 })
            : t('app.providers.test.okModelFailed', { model: firstModelId, message: modelResult.errorText ?? '' })}
      </p>
    ) : null

  const result = (
    <div aria-live="polite" data-part="provider-test-result" className="mt-2">
      {test.phase === 'testing' ? (
        <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">
          {t('app.setup.provider.test.testing')}
        </p>
      ) : test.phase === 'ok' ? (
        <div>
          <p
            data-part="provider-test-ok"
            className="text-[length:var(--fs-13)] font-medium text-[color:var(--success)]"
          >
            {t('app.providers.test.okTitle')}
          </p>
          <p className="mt-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
            {test.count !== null
              ? t('app.providers.test.okDetail', { latency: test.latencyMs, count: test.count })
              : t('app.providers.test.okLatencyOnly', { latency: test.latencyMs })}
          </p>
          {modelSegment}
        </div>
      ) : test.phase === 'failed' ? (
        <div>
          <p
            data-part="provider-test-failed"
            className="text-[length:var(--fs-13)] font-medium text-[color:var(--danger)]"
          >
            {t('app.providers.test.failedTitle')}
          </p>
          {/* The server message stays verbatim (English developer text). */}
          <p data-part="provider-test-failed-message" className="mt-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
            {test.message}
          </p>
        </div>
      ) : null}
    </div>
  )
  return { testing: test.phase === 'testing', run, result }
}

/** The 检测 link-button (R77): sits at the key row's trailing edge. */
export function ConnectionTestButton({ testing, run }: { testing: boolean; run(): void }): ReactNode {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      data-part="provider-test"
      disabled={testing}
      onClick={run}
      className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[length:var(--fs-12)] text-[color:var(--text-2)] underline decoration-[color:var(--border-strong)] underline-offset-2 transition-colors hover:text-[color:var(--text)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
    >
      {t('app.providers.test.detect')}
    </button>
  )
}
