import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type {
  ComputerAction,
  ComputerApp,
  ComputerAppSession,
  ComputerActionResult,
  ComputerObservation,
  ComputerPort,
  ComputerStatus,
  ComputerTree,
  ComputerImage,
  Logger,
} from '@infinia/v2-protocol'

import type { ToolContext } from '../types.js'

/**
 * Fixtures for the computer tool tests (specs/computer/SPEC.md): a fake port
 * that records every call plus the shared status/observation fixtures. No
 * runtime here — tests assert against the recorded calls and the results the
 * knobs program.
 */

export const NOTES_APP: ComputerApp = { id: 'app-notes', name: 'Notes', bundleId: 'com.apple.notes' }

/** macOS with every permission granted (the gate passes). */
export function macGranted(): ComputerStatus {
  return {
    platform: 'mac',
    permissions: [
      { id: 'accessibility', label: 'accessibility', status: 'granted' },
      { id: 'screenRecording', label: 'screen recording', status: 'granted' },
    ],
    capabilities: ['accessibility'],
  }
}

export function makeObservation(
  options: { snapshotId?: string; tree?: ComputerTree | undefined; image?: ComputerImage | undefined } = {},
): ComputerObservation {
  return {
    snapshotId: options.snapshotId ?? 'snap-1',
    window: { id: 'win-1', title: 'Notes' },
    ...(options.tree === undefined
      ? {}
      : {
          tree: options.tree,
        }),
    ...(options.image === undefined
      ? {}
      : {
          image: options.image,
        }),
  }
}

/** A tree + JPEG observation, the E4 fixture. */
export function fullObservation(options: { snapshotId?: string } = {}): ComputerObservation {
  return makeObservation({
    ...options,
    tree: { text: 'window "Notes"\n  button 12 "Save"', truncated: [] },
    image: { mediaType: 'image/jpeg', width: 800, height: 600, contentBase64: 'QUJD' },
  })
}

export interface FakeComputerPortCalls {
  status: number
  requestAccess: number
  listApps: number
  open: string[]
  observe: { sessionId: string; options: { tree: boolean; screenshot: boolean } }[]
  act: { sessionId: string; snapshotId: string; action: ComputerAction }[]
  stop: string[]
}

/** Records every port call; each answer comes from a public knob. */
export class FakeComputerPort implements ComputerPort {
  readonly calls: FakeComputerPortCalls = { status: 0, requestAccess: 0, listApps: 0, open: [], observe: [], act: [], stop: [] }

  statusResult: ComputerStatus = macGranted()
  requestAccessResult: ComputerStatus = macGranted()
  apps: ComputerApp[] = [NOTES_APP]
  observeResult: ComputerObservation = fullObservation()
  actResult: ComputerActionResult = { status: 'completed', effect: 'applied', observation: fullObservation({ snapshotId: 'snap-2' }) }
  openError: unknown = undefined
  observeError: unknown = undefined
  actError: unknown = undefined
  stopError: unknown = undefined

  async status(): Promise<ComputerStatus> {
    this.calls.status += 1
    return this.statusResult
  }

  async requestAccess(): Promise<ComputerStatus> {
    this.calls.requestAccess += 1
    return this.requestAccessResult
  }

  async listApps(): Promise<ComputerApp[]> {
    this.calls.listApps += 1
    return this.apps
  }

  async open(appId: string): Promise<ComputerAppSession> {
    if (this.openError !== undefined) throw this.openError
    this.calls.open.push(appId)
    return { sessionId: sessionIdOf(appId), app: { id: appId, name: appId } }
  }

  async observe(
    sessionId: string,
    options: { tree: boolean; screenshot: boolean },
  ): Promise<ComputerObservation> {
    if (this.observeError !== undefined) throw this.observeError
    this.calls.observe.push({ sessionId, options })
    return this.observeResult
  }

  async act(
    sessionId: string,
    snapshotId: string,
    action: ComputerAction,
  ): Promise<ComputerActionResult> {
    if (this.actError !== undefined) throw this.actError
    this.calls.act.push({ sessionId, snapshotId, action })
    return this.actResult
  }

  async stop(sessionId: string): Promise<void> {
    if (this.stopError !== undefined) throw this.stopError
    this.calls.stop.push(sessionId)
  }
}

/** The deterministic upstream session id the fake hands out for an app. */
export function sessionIdOf(appId: string): string {
  return `up-${appId}`
}

/** A tool context over the fake ports, ready for direct `execute` calls. */
export function makeComputerContext(overrides: { sessionId?: string; signal?: AbortSignal; log?: Logger } = {}): ToolContext {
  return {
    sessionId: overrides.sessionId ?? 's_1',
    turnId: 't_1',
    callId: 'c_1',
    workspaceRoot: '/tmp/ws',
    grantedPaths: [],
    signal: overrides.signal ?? new AbortController().signal,
    log: overrides.log ?? new FakeLogger(),
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
  }
}
