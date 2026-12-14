import type { UpdateState, UpdateStatus } from '@infinia/v2-protocol'

// Desktop update engine (spec S-20 更新器状态机, R15–R19): the main-process
// adapter around Electron's built-in `autoUpdater`. The updater enters only
// through the `AutoUpdaterLike` port so the state machine is unit-testable
// against a fake (tests never launch real Electron). The engine owns the S-20
// machine — idle → checking → downloading → ready / failed — and pushes the
// `UpdateStatus` projection (S-14 R29) on every transition.

/** Info payload of the `update-available` / `update-not-available` events. */
export interface UpdateInfoLike {
  version?: unknown
}

/** Info payload of the `download-progress` event. */
export interface DownloadProgressLike {
  percent?: unknown
}

/** The events the engine consumes, with their listener shapes. */
export interface AutoUpdaterEvents {
  'checking-for-updates': () => void
  'update-available': (info: UpdateInfoLike) => void
  'update-not-available': (info: UpdateInfoLike) => void
  'download-progress': (progress: DownloadProgressLike) => void
  'update-downloaded': (info: UpdateInfoLike) => void
  error: (error: Error) => void
}

export type AutoUpdaterEventName = keyof AutoUpdaterEvents

/**
 * The slice of Electron's `autoUpdater` this engine touches. On macOS and
 * Windows (Squirrel) `checkForUpdates()` also starts the download, so the
 * engine never needs `downloadUpdate()`.
 */
export interface AutoUpdaterLike {
  setFeedURL(options: { url: string }): void
  checkForUpdates(): void
  quitAndInstall(): void
  on(event: AutoUpdaterEventName, listener: (...args: never[]) => void): void
}

/** Error with a stable machine-readable code (S-14 UPDATE_CONFLICT, R30). */
export class UpdateEngineError extends Error {
  constructor(
    readonly code: 'UPDATE_CONFLICT',
    message: string,
  ) {
    super(message)
    this.name = 'UpdateEngineError'
  }
}

export interface UpdateEngineOptions {
  updater: AutoUpdaterLike
  feedUrl: string
  currentVersion: string
}

export type UpdateStateListener = (status: UpdateStatus) => void

/** Transition input; `currentVersion` is filled in from the constructor. */
interface UpdateProjection {
  status: UpdateState
  latestVersion?: string
  progress?: number
}

/** Check-phase settlement: version found (maybe unnamed) or `null` = current. */
interface CheckSettler {
  resolve(version: string | null): void
  reject(error: Error): void
}

/** Download-phase settlement (the host's `download(onProgress)` join). */
interface DownloadSettler {
  resolve(): void
  reject(error: Error): void
}

function asVersion(info: UpdateInfoLike): string | undefined {
  return typeof info.version === 'string' && info.version !== '' ? info.version : undefined
}

function asPercent(progress: DownloadProgressLike): number | undefined {
  if (typeof progress.percent !== 'number' || !Number.isFinite(progress.percent)) return undefined
  return Math.min(100, Math.max(0, Math.round(progress.percent)))
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * Drives one update cycle against the platform updater. `check()` resolves at
 * check-settle (version found or "already current"); the Squirrel updaters
 * download during the check, so the download continues in the background and
 * `awaitDownload()` joins it, forwarding progress. `install()` is only valid
 * on `ready` (S-14 R30). Any updater error lands the machine on `failed` while
 * the previous version keeps running (R19).
 */
export class UpdateEngine {
  private readonly updater: AutoUpdaterLike
  private readonly currentVersion: string
  private readonly listeners = new Set<UpdateStateListener>()
  private state: UpdateStatus
  private checkSettler: CheckSettler | null = null
  private downloadSettler: DownloadSettler | null = null

  constructor(options: UpdateEngineOptions) {
    this.updater = options.updater
    this.currentVersion = options.currentVersion
    this.state = { currentVersion: options.currentVersion, status: 'idle' }
    this.updater.setFeedURL({ url: options.feedUrl })
    this.updater.on('checking-for-updates', () => {
      if (this.checkSettler === null) return
      this.transition({ status: 'checking' })
    })
    this.updater.on('update-available', (info: UpdateInfoLike) => {
      if (this.checkSettler === null) return
      const version = asVersion(info)
      this.transition({
        status: 'downloading',
        ...(version === undefined ? {} : { latestVersion: version }),
        progress: 0,
      })
      this.settleCheck(version ?? '')
    })
    this.updater.on('update-not-available', () => {
      if (this.checkSettler === null) return
      this.transition({ status: 'idle' })
      this.settleCheck(null)
    })
    this.updater.on('download-progress', (progress: DownloadProgressLike) => {
      if (this.state.status !== 'downloading') return
      const percent = asPercent(progress)
      if (percent === undefined) return
      this.transition({
        status: 'downloading',
        ...(this.state.latestVersion === undefined ? {} : { latestVersion: this.state.latestVersion }),
        progress: percent,
      })
    })
    this.updater.on('update-downloaded', (info: UpdateInfoLike) => {
      const version = asVersion(info) ?? this.state.latestVersion
      this.transition({
        status: 'ready',
        ...(version === undefined ? {} : { latestVersion: version }),
      })
      const download = this.downloadSettler
      this.downloadSettler = null
      download?.resolve()
    })
    this.updater.on('error', (error: Error) => {
      this.fail(toError(error))
    })
  }

  /** The `UpdateStatus` projection (S-14 R29). */
  status(): UpdateStatus {
    return { ...this.state }
  }

  /** Registers a push listener (`platform:updateState`); returns unsubscribe. */
  subscribe(listener: UpdateStateListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Runs one check; resolves with the newer version (empty string when the
   * `update-available` event carried none) or `null` when already up to date.
   * Per the state machine only `idle`/`failed` may check — a call while a
   * cycle is `checking`/`downloading` or an update is `ready` is a no-op
   * returning `null` without touching the updater.
   */
  async check(): Promise<string | null> {
    if (this.state.status !== 'idle' && this.state.status !== 'failed') return null
    const promise = new Promise<string | null>((resolve, reject) => {
      this.checkSettler = { resolve, reject }
    })
    try {
      this.updater.checkForUpdates()
    } catch (error) {
      // The synchronous throw reaches the caller directly; the never-returned
      // promise is dropped, so the settler must not also be rejected.
      this.checkSettler = null
      this.transition({ status: 'failed' })
      throw toError(error)
    }
    return promise
  }

  /**
   * Joins the download the check started (Squirrel downloads during
   * `checkForUpdates`), forwarding integer progress 0–100. Resolves when the
   * update is downloaded; rejects on updater error or when nothing is being
   * downloaded.
   */
  async awaitDownload(onProgress: (progress: number) => void): Promise<void> {
    if (this.state.status === 'ready') {
      onProgress(100)
      return
    }
    if (this.state.status !== 'downloading') {
      throw new Error(`no update is being downloaded (status '${this.state.status}')`)
    }
    const promise = new Promise<void>((resolve, reject) => {
      this.downloadSettler = { resolve, reject }
    })
    const progressListener = (status: UpdateStatus): void => {
      if (status.status === 'downloading' && status.progress !== undefined) onProgress(status.progress)
    }
    this.listeners.add(progressListener)
    try {
      await promise
    } finally {
      this.listeners.delete(progressListener)
    }
  }

  /**
   * S-14 R30: only a `ready` update installs. `quitAndInstall()` runs in the
   * background; the returned projection is the one at acceptance.
   */
  install(): UpdateStatus {
    if (this.state.status !== 'ready') {
      throw new UpdateEngineError(
        'UPDATE_CONFLICT',
        `install requires status 'ready', current status is '${this.state.status}'`,
      )
    }
    this.updater.quitAndInstall()
    return this.status()
  }

  /**
   * One shared failure path: `failed` keeps a known `latestVersion` (R19);
   * open waiters reject with the updater's message.
   */
  private fail(error: Error): void {
    const check = this.checkSettler
    const download = this.downloadSettler
    this.checkSettler = null
    this.downloadSettler = null
    this.transition({
      status: 'failed',
      ...(this.state.latestVersion === undefined ? {} : { latestVersion: this.state.latestVersion }),
    })
    download?.reject(error)
    check?.reject(error)
  }

  /**
   * Settles the check phase. With a version found the cycle continues into
   * the download, so the settler slot is replaced by a no-op (a later `fail`
   * must not double-settle an already resolved promise).
   */
  private settleCheck(version: string | null): void {
    const check = this.checkSettler
    if (check === null) return
    if (version !== null) {
      this.checkSettler = { resolve: () => undefined, reject: () => undefined }
    } else {
      this.checkSettler = null
    }
    check.resolve(version)
  }

  private transition(next: UpdateProjection): void {
    const status: UpdateStatus = { currentVersion: this.currentVersion, status: next.status }
    if (next.latestVersion !== undefined) status.latestVersion = next.latestVersion
    if (next.progress !== undefined) status.progress = next.progress
    this.state = status
    for (const listener of [...this.listeners]) listener({ ...status })
  }
}
