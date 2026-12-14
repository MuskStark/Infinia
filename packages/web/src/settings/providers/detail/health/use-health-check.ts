// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/ModelList/useHealthCheck.ts` (301) — the single-key
// path (R59): no credential preparation/versioning, no skip reasons, no
// persisted status cache and no summary toast; data access became the
// injected Api's `testProvider(id, {modelId})` route (S-15 R50) instead of
// the Redux/SWR store, results live in component state only (specs/web
// R69: never persisted, kept for the page session), and every run starts
// by aborting the in-flight one (upstream abort-restart kept).
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'

import { describeError } from '../../../../setup/common.js'
import { truncateReason } from './helpers.js'
import { runModelChecks } from './runner.js'
import type { ModelCheckProbeOutcome } from './runner.js'
import type { ModelHealthView } from './types.js'

/** The seam the model rows, the header button and the dialog share. */
export interface ModelHealthController {
  /** One model's view; `undefined` = never checked (`unchecked`). */
  resultOf(modelId: string): ModelHealthView | undefined
  /** True while a run (single or batch) is in flight. */
  isRunning: boolean
  /** Finished / total probes of the current run. */
  progress: { done: number; total: number }
  /** Checks one model (aborts an in-flight run first, R69). */
  checkOne(modelId: string): void
  /** Checks every id with concurrency 3 (aborts an in-flight run first). */
  checkAll(modelIds: readonly string[]): void
  /** Stops the current run; finished rows keep their result (E145). */
  stop(): void
}

export function useModelHealthCheck(providerId: string, api: Api | null): ModelHealthController {
  const { t } = useTranslation()
  const [views, setViews] = useState<Record<string, ModelHealthView>>({})
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const viewsRef = useRef(views)
  const runIdRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  viewsRef.current = views

  useEffect(() => {
    // A provider switch abandons the run and drops its results (R69: state
    // lives in this hook only — nothing persisted). The cleanup covers
    // unmount.
    abortRef.current?.abort()
    runIdRef.current += 1
    setViews({})
    setRunning(false)
    setProgress({ done: 0, total: 0 })
    return () => {
      abortRef.current?.abort()
    }
  }, [providerId])

  /** The `{modelId}` probe route (S-15 R50); failures are values, not throws. */
  const probe = useCallback(
    async (modelId: string, signal: AbortSignal): Promise<ModelCheckProbeOutcome> => {
      if (api === null) return { status: 'error', errorText: 'no api' }
      try {
        const result = await api.providers.testProvider(providerId, { modelId }, { signal })
        if (!result.ok) {
          return {
            status: 'error',
            errorText: truncateReason(result.error?.message ?? t('app.providers.health.failed')),
          }
        }
        return { status: 'ok', latencyMs: result.latencyMs ?? 0 }
      } catch (error: unknown) {
        return { status: 'error', errorText: truncateReason(describeError(error)) }
      }
    },
    [api, providerId, t],
  )

  const startRun = useCallback(
    (targets: readonly string[]): void => {
      if (api === null || targets.length === 0) return
      // Abort-restart (upstream contract): a new run abandons the old one.
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      runIdRef.current += 1
      const runId = runIdRef.current
      const preRun = viewsRef.current
      setViews((current) => {
        const next = { ...current }
        for (const id of targets) next[id] = { status: 'checking' }
        return next
      })
      setRunning(true)
      setProgress({ done: 0, total: targets.length })
      let done = 0
      void runModelChecks({
        modelIds: targets,
        probe,
        signal: controller.signal,
        onResult: (modelId, outcome) => {
          if (runIdRef.current !== runId) return
          done += 1
          setProgress({ done, total: targets.length })
          setViews((current) => ({ ...current, [modelId]: outcome }))
        },
      }).then(() => {
        if (runIdRef.current !== runId) return
        abortRef.current = null
        setRunning(false)
        if (!controller.signal.aborted) return
        // E145: stopped rows keep their result; unresolved rows revert to
        // their pre-run view (or to `unchecked` when never checked).
        setViews((current) => {
          const next = { ...current }
          for (const id of targets) {
            if (next[id]?.status !== 'checking') continue
            const before = preRun[id]
            if (before === undefined) delete next[id]
            else next[id] = before
          }
          return next
        })
      })
    },
    [api, probe],
  )

  const checkOne = useCallback((modelId: string): void => startRun([modelId]), [startRun])
  const checkAll = useCallback((modelIds: readonly string[]): void => startRun(modelIds), [startRun])
  const stop = useCallback((): void => {
    abortRef.current?.abort()
  }, [])

  return {
    resultOf: (modelId: string) => views[modelId],
    isRunning: running,
    progress,
    checkOne,
    checkAll,
    stop,
  }
}
