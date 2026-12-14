/*
 * F6.1 startup gate. Deliberately OUT of the router (the card offers either a
 * /startup route or a gate layer; this is the latter): the boot screen must
 * cover the whole window — the shell's tab bar, nav rail and tabs hydration
 * must not run against a server that has not answered /health yet, and a
 * router-mounted gate would keep them mounted and re-run on every visit.
 *
 * Flow: no injected token (host present, token empty) → the "open from the
 * app" notice, no requests at all. Otherwise GET /health, then GET
 * /setup/status: ready → render the app (the router mounts at the current
 * URL); needsSetup → record the verdict, render the app, and the root
 * route's beforeLoad redirects everything except /setup to the wizard.
 * Health failures auto-retry up to `retryLimit` consecutive failures, then
 * stop and show the reason with a manual retry (which resets the count).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ApiError } from '@infinia/v2-client'

import { useApi } from '../chat/session/api.js'
import { readInjectedBootstrap, type InfiniaHostBootstrap } from '../app/host.js'
import { setStartupVerdict, useStartupVerdictStore } from './verdict.js'
import { StartupBooting, StartupFailure, StartupNoToken } from './StartupScreens.js'

/** Consecutive health failures before auto-retry stops (default). */
export const DEFAULT_RETRY_LIMIT = 3
/** Delay between automatic attempts (default). */
export const DEFAULT_RETRY_DELAY_MS = 1500

export interface StartupGateProps {
  children: ReactNode
  /**
   * Reads the host injection; defaults to `window.__INFINIA__`. Present with
   * an empty token → the no-token notice. Absent entirely → the documented
   * loopback-dev fallback (app/host.ts): the gate proceeds.
   */
  host?: (() => InfiniaHostBootstrap | undefined) | undefined
  /** Consecutive failures before auto-retry stops; manual retry resets it. */
  retryLimit?: number | undefined
  /** Pause between automatic attempts. */
  retryDelayMs?: number | undefined
}

type Phase = 'checking' | 'failed'

/**
 * True when a host injected `window.__INFINIA__` but left the token empty —
 * the "open from the app" case. A wholly absent injection stays the dev
 * fallback and does NOT block (host.ts contract, and tests rely on it).
 */
export function isTokenMissing(host: () => InfiniaHostBootstrap | undefined): boolean {
  const injected = host()
  return injected !== undefined && (injected.token ?? '') === ''
}

/** The user-visible failure reason: the error's own message. */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function StartupGate({
  children,
  host = readInjectedBootstrap,
  retryLimit = DEFAULT_RETRY_LIMIT,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
}: StartupGateProps): ReactNode {
  const api = useApi()
  const verdict = useStartupVerdictStore((state) => state.verdict)
  const noToken = isTokenMissing(host)
  const [phase, setPhase] = useState<Phase>('checking')
  const [reason, setReason] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [nonce, setNonce] = useState(0)
  // Refs mirror the state the async check loop reads and writes across runs.
  const attemptRef = useRef(0)
  const runIdRef = useRef(0)

  useEffect(() => {
    if (noToken) return
    const runId = runIdRef.current + 1
    runIdRef.current = runId
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | null = null

    const check = async (): Promise<void> => {
      try {
        await api.health.getHealth({ signal: controller.signal })
        if (runId !== runIdRef.current) return
        const status = await api.health.getSetupStatus({ signal: controller.signal })
        if (runId !== runIdRef.current) return
        attemptRef.current = 0
        setAttempt(0)
        setReason('')
        setStartupVerdict(status.needsSetup ? 'needs-setup' : 'ready')
      } catch (error) {
        if (runId !== runIdRef.current || controller.signal.aborted) return
        const nextAttempt = attemptRef.current + 1
        attemptRef.current = nextAttempt
        setAttempt(nextAttempt)
        setReason(describeError(error))
        if (nextAttempt >= retryLimit) {
          // Stop auto-retrying; only the manual button moves from here.
          setPhase('failed')
          return
        }
        timer = setTimeout(() => {
          if (runId !== runIdRef.current) return
          setNonce((value) => value + 1)
        }, retryDelayMs)
      }
    }

    void check()
    return () => {
      runIdRef.current += 1
      controller.abort()
      if (timer !== null) clearTimeout(timer)
    }
  }, [api, noToken, nonce, retryDelayMs, retryLimit])

  const retryManually = (): void => {
    attemptRef.current = 0
    setAttempt(0)
    setPhase('checking')
    setNonce((value) => value + 1)
  }

  if (noToken) return <StartupNoToken />
  if (verdict === 'pending') {
    if (phase === 'failed') {
      return <StartupFailure reason={reason} retryLimit={retryLimit} onRetry={retryManually} />
    }
    return <StartupBooting attempt={attempt} retryLimit={retryLimit} />
  }
  return <>{children}</>
}
