import type { Clock, UpdateState, UpdateStatus } from '@infinia/v2-protocol'

/**
 * Update checking and installation (spec S-14 rules R27–R31). The service is
 * the delegate: the desktop host's updater performs check, download and
 * install through the injected {@link UpdateBridge} and the service projects
 * its progress into the `UpdateStatus` resource. Without a bridge (browser,
 * plain `infinia serve`) the service degrades to the constant idle status
 * and refuses installs (R28). The update domain emits no protocol events
 * (R31) — progress is polled via `GET /updates` (F4.10).
 */

/** Error codes raised by the update domain (S-15 error table). */
export type UpdateErrorCode = 'UPDATE_CONFLICT'

/** Error with a stable machine-readable `code`. */
export class UpdateError extends Error {
  readonly code: UpdateErrorCode

  constructor(code: UpdateErrorCode, message: string) {
    super(message)
    this.name = 'UpdateError'
    this.code = code
  }
}

/**
 * The desktop update bridge (S-14 R27/R29; implemented later by the desktop
 * shell, S-20). The composition root maps the host updater onto this
 * interface; the service drives it through the S-14 state machine.
 */
export interface UpdateBridge {
  /**
   * Checks the update source; resolves with the latest version when one
   * exists **newer than `currentVersion`**, or `null` when already up to
   * date (an up-to-date answer maps back to `idle` without
   * `latestVersion`, R29).
   */
  check(): Promise<string | null>
  /**
   * Downloads the update found by `check()`, reporting progress as
   * integers 0–100 through the callback (E29's ramp).
   */
  download(onProgress: (progress: number) => void): Promise<void>
  /**
   * Quit-and-install (S-20): the host exits and relaunches into the new
   * version; the next process starts from `idle`. A rejection rolls the
   * status back to `failed` while the old version keeps running (R30).
   */
  install(): Promise<void>
}

/** In-memory state behind `status()`; replaced whole at every transition. */
interface UpdateMachineState {
  status: UpdateState
  latestVersion?: string
  progress?: number
}

export interface UpdateServiceOptions {
  /** Injectable time; reserved (no timestamp leaves this service, R31). */
  clock?: Clock | undefined
  /** The running version, reported by every `status()` call. */
  currentVersion: string
  /** The desktop bridge; absent = browser degradation (R28). */
  bridge?: UpdateBridge | undefined
}

export class UpdateService {
  private readonly currentVersion: string
  private readonly bridge: UpdateBridge | undefined
  private state: UpdateMachineState = { status: 'idle' }

  constructor(options: UpdateServiceOptions) {
    this.currentVersion = options.currentVersion
    this.bridge = options.bridge
  }

  /**
   * The `UpdateStatus` projection (R27/R28): `latestVersion` only once a
   * newer version is known, `progress` only while downloading.
   */
  status(): UpdateStatus {
    const status: UpdateStatus = { currentVersion: this.currentVersion, status: this.state.status }
    if (this.state.latestVersion !== undefined) status.latestVersion = this.state.latestVersion
    if (this.state.progress !== undefined) status.progress = this.state.progress
    return status
  }

  /**
   * Runs one check on the bridge (R29): `checking` → `downloading` (with
   * the bridge's progress ramp) → `ready`, or `failed` on any bridge error;
   * "already up to date" returns to `idle` without `latestVersion`. Without
   * a bridge this is a no-op — the status stays idle (R28). A check while
   * `checking`/`downloading`/`ready` is ignored; `idle` and `failed` may
   * re-check (state machine, S-14).
   */
  async check(): Promise<void> {
    const bridge = this.bridge
    if (bridge === undefined) return
    if (this.state.status !== 'idle' && this.state.status !== 'failed') return
    this.state = { status: 'checking' }
    try {
      const latest = await bridge.check()
      if (latest === null) {
        this.state = { status: 'idle' }
        return
      }
      this.state = { status: 'downloading', latestVersion: latest, progress: 0 }
      await bridge.download((progress) => {
        if (this.state.status !== 'downloading') return
        this.state = {
          status: 'downloading',
          latestVersion: latest,
          progress: clampProgress(progress),
        }
      })
      this.state = { status: 'ready', latestVersion: latest }
    } catch {
      this.state =
        this.state.latestVersion === undefined
          ? { status: 'failed' }
          : { status: 'failed', latestVersion: this.state.latestVersion }
    }
  }

  /**
   * S-14 R30: only a `ready` update is accepted — the returned status is
   * the one at acceptance (the route answers 202 with it) and the host
   * quit-and-install runs in the background; an install failure lands the
   * state back on `failed` (rollback, R30). Every other state — including
   * the bridgeless idle — throws `UPDATE_CONFLICT` (409) with no side
   * effect (E28).
   */
  async install(): Promise<UpdateStatus> {
    if (this.state.status !== 'ready') {
      throw new UpdateError(
        'UPDATE_CONFLICT',
        `install requires status 'ready', current status is '${this.state.status}'`,
      )
    }
    const accepted = this.status()
    const bridge = this.bridge
    if (bridge !== undefined) {
      void bridge.install().catch(() => {
        this.state =
          this.state.latestVersion === undefined
            ? { status: 'failed' }
            : { status: 'failed', latestVersion: this.state.latestVersion }
      })
    }
    return accepted
  }
}

function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0
  return Math.min(100, Math.max(0, Math.round(progress)))
}
