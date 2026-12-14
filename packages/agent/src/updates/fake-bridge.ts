import type { UpdateBridge } from './service.js'

/**
 * A scripted {@link UpdateBridge} for tests — the real bridge arrives with
 * the desktop shell (S-20). Every method is awaitable and synchronous in
 * effect, so tests observe each state-machine step deterministically.
 */

export interface FakeUpdateBridgeScript {
  /** `check()` resolution; `null` = already up to date (R29). */
  latestVersion?: string | null
  /** Progress values emitted, in order, during `download()`. */
  progressSteps?: readonly number[]
  /** Makes `check()` reject with this error (→ `failed`). */
  failCheck?: Error
  /** Makes `download()` reject with this error (→ `failed`). */
  failDownload?: Error
  /** Makes `install()` reject with this error (R30 rollback → `failed`). */
  failInstall?: Error
}

export class FakeUpdateBridge implements UpdateBridge {
  checks = 0
  installs = 0
  /** Progress values actually delivered to the service callback. */
  readonly progressEvents: number[] = []
  private readonly script: FakeUpdateBridgeScript

  constructor(script: FakeUpdateBridgeScript = {}) {
    this.script = script
  }

  async check(): Promise<string | null> {
    this.checks += 1
    if (this.script.failCheck !== undefined) throw this.script.failCheck
    return this.script.latestVersion ?? null
  }

  async download(onProgress: (progress: number) => void): Promise<void> {
    if (this.script.failDownload !== undefined) throw this.script.failDownload
    for (const step of this.script.progressSteps ?? []) {
      this.progressEvents.push(step)
      onProgress(step)
    }
  }

  async install(): Promise<void> {
    this.installs += 1
    if (this.script.failInstall !== undefined) throw this.script.failInstall
  }
}
