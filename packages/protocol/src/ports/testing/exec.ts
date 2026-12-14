import type { ExecOptions, ExecPort, ExecResult } from '../exec.js'

/** Recorded `run` invocation; `options` is stored as given (whitelist included). */
export interface ExecCall {
  command: string
  options: ExecOptions
}

/**
 * Programmable `ExecPort`: results are queued per call (falling back to a
 * configurable default), and every invocation is recorded. It performs no
 * timeout, truncation or kill simulation — those semantics belong to the
 * adapters; tests that need them program the corresponding result.
 */
export class FakeExecPort implements ExecPort {
  readonly calls: ExecCall[] = []

  private queue: ExecResult[] = []
  private fallback: ExecResult = { stdout: '', stderr: '', exitCode: 0, timedOut: false, truncated: false }

  /** Queue the result returned by the next `run` call. */
  enqueue(result: ExecResult): void {
    this.queue.push(result)
  }

  /** Result used when the queue is empty (defaults to a clean exit 0). */
  setFallback(result: ExecResult): void {
    this.fallback = result
  }

  async run(command: string, options: ExecOptions): Promise<ExecResult> {
    this.calls.push({ command, options })
    const next = this.queue.shift()
    return next ?? this.fallback
  }
}
