import type { UpdateStatus } from '@infinia/v2-protocol'

import { UpdateEngineError, type UpdateEngine } from './update-engine.js'
import type { UpdateControlHandlers } from './update-control.js'

// Update projection and control facade (spec S-20 更新器状态机, R15–R19; card
// R3.3; 〔2026-12-13 补 · 发布卡〕). The monitor is the single object the IPC
// channel, the tray and the control server talk to. With an engine (a signed
// packaged macOS build with a resolved feed — Squirrel.Mac; Windows rides the
// same engine shape for its future Squirrel backend) it drives the real
// autoUpdater cycle. With an availability checker (an unsigned macOS build —
// Squirrel.Mac cannot finish that auto-install) it drives the honest manual
// path: fetch the feed, project `available` with the version, notes and
// download URL, and refuse installs. Without either (dev builds, Linux, no
// feed) every check honestly answers the constant idle projection
// (R15/R17) and installs are refused (S-14 R28 semantics).

/** The slice of the engine the monitor uses (fakes keep tests Electron-free). */
export interface UpdateEngineLike {
  status(): UpdateStatus
  subscribe(listener: (status: UpdateStatus) => void): () => void
  check(): Promise<string | null>
  awaitDownload(onProgress: (progress: number) => void): Promise<void>
  install(): UpdateStatus
}

/**
 * The no-auto-install seam (〔2026-12-13 补〕): one check projects the
 * `UpdateStatus` — `available` with the manual download info, `idle` when up
 * to date, `failed` when the feed cannot be read.
 */
export interface UpdateAvailabilityLike {
  check(): Promise<UpdateStatus>
}

export interface UpdateMonitorDeps {
  /** Absent = updater disabled (dev, Linux, no feed): constant idle. */
  engine?: UpdateEngineLike | undefined
  /** Present when the build cannot auto-install; engine takes precedence. */
  availability?: UpdateAvailabilityLike | undefined
  /** The running version, reported by every projection. */
  currentVersion: string
}

export type UpdateStatusListener = (status: UpdateStatus) => void

const IDLE_STATE: unique symbol = Symbol('idle')

export class UpdateMonitor {
  private readonly engine: UpdateEngineLike | undefined
  private readonly availability: UpdateAvailabilityLike | undefined
  private readonly currentVersion: string
  private readonly listeners = new Set<UpdateStatusListener>()
  private unsubscribe: (() => void) | typeof IDLE_STATE = IDLE_STATE
  /** The cached availability projection (the manual mode has no engine to ask). */
  private availabilityState: UpdateStatus | null = null
  private availabilityInFlight = false

  constructor(deps: UpdateMonitorDeps) {
    this.engine = deps.engine
    this.availability = deps.availability
    this.currentVersion = deps.currentVersion
  }

  getStatus(): UpdateStatus {
    if (this.engine !== undefined) return this.engine.status()
    if (this.availability !== undefined && this.availabilityState !== null) return this.availabilityState
    return { currentVersion: this.currentVersion, status: 'idle' }
  }

  /**
   * Runs one check cycle. With the engine the result is the projection at
   * check-settle: `idle` ("already up to date"), `downloading` (a newer
   * version is arriving) or `failed`. With the availability checker it is the
   * manual projection: `available` (a newer version with its download info),
   * `idle` or `failed`; concurrent calls collapse onto the in-flight one.
   */
  async check(): Promise<UpdateStatus> {
    if (this.engine !== undefined) {
      await this.engine.check()
      return this.getStatus()
    }
    const availability = this.availability
    if (availability === undefined) return this.getStatus()
    if (this.availabilityInFlight) return this.getStatus()
    this.availabilityInFlight = true
    try {
      this.availabilityState = await availability.check()
    } finally {
      this.availabilityInFlight = false
    }
    for (const listener of [...this.listeners]) listener({ ...this.availabilityState })
    return this.getStatus()
  }

  /**
   * S-14 R30: only a `ready` update installs. In the availability mode there
   * is never a ready update — the check refuses with `UPDATE_CONFLICT`
   * instead of starting an auto-install the build cannot finish
   * (〔2026-12-13 补〕).
   */
  async install(): Promise<UpdateStatus> {
    if (this.engine === undefined) {
      throw new UpdateEngineError(
        'UPDATE_CONFLICT',
        this.availability !== undefined
          ? 'this build cannot auto-install unsigned updates; download the new version manually'
          : 'the desktop updater is not enabled in this build',
      )
    }
    return this.engine.install()
  }

  /** Registers a push listener (`platform:updateState`); returns unsubscribe. */
  onState(listener: UpdateStatusListener): () => void {
    if (this.engine === undefined) {
      this.listeners.add(listener)
      return () => {
        this.listeners.delete(listener)
      }
    }
    if (this.unsubscribe === IDLE_STATE) {
      // One engine subscription fan-outs to every listener (R14 shape).
      this.unsubscribe = this.engine.subscribe((status) => {
        for (const target of [...this.listeners]) target(status)
      })
    }
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0 && this.unsubscribe !== IDLE_STATE) {
        this.unsubscribe()
        this.unsubscribe = IDLE_STATE
      }
    }
  }

  /**
   * The `UpdateControlHandlers` for the loopback bridge pipe (spec
   * 「更新桥的进程间通道」); only started when the engine exists.
   */
  controlHandlers(): UpdateControlHandlers {
    const engine = this.engine
    if (engine === undefined) throw new Error('no update engine: the bridge pipe is not started')
    return {
      check: () => engine.check(),
      download: (onProgress) => engine.awaitDownload(onProgress),
      install: async () => {
        engine.install()
      },
    }
  }
}
