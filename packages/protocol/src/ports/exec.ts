/**
 * Subprocess port (plan §2.1 adapters/src/exec). The `run-command` tool
 * (R1.10) reaches processes only through this port, so the core never imports
 * `node:child_process`.
 */

export interface ExecOptions {
  /** Working directory; the sandbox decides whether it must lie inside a root. */
  cwd?: string
  /**
   * Environment whitelist: exactly these variables are passed to the child
   * process. Implementations must not leak anything else from the host.
   */
  env: Record<string, string>
  /** Kill the process after this many milliseconds; then `timedOut` is true. */
  timeoutMs?: number
  /**
   * Per-stream output cap in bytes: `stdout` and `stderr` are each truncated
   * to this size, and `truncated` reports whether either was cut.
   */
  outputLimitBytes: number
  /** Aborting the signal kills the process; `exitCode` follows the platform. */
  signal?: AbortSignal
}

export interface ExecResult {
  /** UTF-8 decoded output, possibly truncated per `outputLimitBytes`. */
  stdout: string
  stderr: string
  /**
   * Exit code, or `127` when the command could not be spawned at all (the
   * OS error then appears in `stderr`).
   */
  exitCode: number
  timedOut: boolean
  truncated: boolean
}

/**
 * The exec port. Implementations run `command` under the platform shell
 * (`/bin/sh -c`, or the Windows equivalent) and must honor `timeoutMs` and
 * `signal` by killing the process before resolving.
 */
export interface ExecPort {
  run(command: string, options: ExecOptions): Promise<ExecResult>
}
