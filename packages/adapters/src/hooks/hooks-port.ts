/// <reference types="node" />

import { spawn } from 'node:child_process'

import type { HooksPort } from '@infinia/v2-agent'
import { HOOK_STDERR_MAX_CHARS, HookOutputSchema } from '@infinia/v2-protocol'
import type { HookDefinition, HookInput, HookOutput, HookRunResult } from '@infinia/v2-protocol'

/**
 * Node implementation of `HooksPort` (specs/hooks/SPEC.md R10, card C16):
 * spawns `def.command` as argv — never through a shell — with `input.cwd` as
 * the working directory, writes the `HookInput` JSON to stdin, and collects
 * stdout (parsed as one output-contract JSON object) and stderr (capped to
 * the contract's 2000 characters). The per-definition `timeoutMs` and the
 * turn's abort signal both kill the child; a spawn failure resolves
 * `exitCode: null` with the error on stderr — the port never rejects.
 */

/** stdout capture cap: hook outputs are small JSON decisions, not payloads. */
const STDOUT_LIMIT_BYTES = 65_536

/** stderr capture cap in bytes; the text is then cut to the contract chars. */
const STDERR_LIMIT_BYTES = HOOK_STDERR_MAX_CHARS * 4

/** Collects one stream up to a byte cap; further chunks only count. */
class StreamCapture {
  private readonly chunks: Buffer[] = []
  private captured = 0

  constructor(private readonly limit: number) {}

  push(chunk: Buffer): void {
    if (this.captured >= this.limit) return
    const room = this.limit - this.captured
    if (chunk.length > room) {
      this.chunks.push(Buffer.from(chunk.subarray(0, room)))
      this.captured += room
      return
    }
    // Copy: chunk buffers are recycled by the stream implementation.
    this.chunks.push(Buffer.from(chunk))
    this.captured += chunk.length
  }

  text(): string {
    return Buffer.concat(this.chunks).toString('utf8')
  }
}

/**
 * stdout → the one output-contract JSON object; anything else (empty stdout,
 * prose, diagnostics around JSON) is `null`, which the aggregator treats as
 * an invalid-output failure (R3.4, fail closed). Lenient schema: unknown
 * keys are stripped, never a failure.
 */
function parseOutput(raw: string): HookOutput | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  let json: unknown
  try {
    json = JSON.parse(trimmed)
  } catch {
    // This runs in the child's close handler: prose on stdout must come back
    // as "no decision", never as a throw that escapes the port.
    return null
  }
  const parsed = HookOutputSchema.safeParse(json)
  return parsed.success ? parsed.data : null
}

function run(definition: HookDefinition, input: HookInput, signal: AbortSignal): Promise<HookRunResult> {
  return new Promise((resolve) => {
    const [file, ...args] = definition.command
    // The schema requires min 1 argv; the type cannot know it (guard for TS).
    if (file === undefined) {
      resolve({ hookId: definition.id, exitCode: null, timedOut: false, output: null, stderr: 'hook command is empty' })
      return
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(file, args, {
        cwd: input.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        // No shell (R10): argv only. The child sees the host environment; the
        // contract fixes cwd and stdin, not env (no hook-specific variables
        // are added — the first version defines none, per the upstream design).
      })
    } catch (error) {
      resolve({
        hookId: definition.id,
        exitCode: null,
        timedOut: false,
        output: null,
        stderr: (error instanceof Error ? error.message : String(error)).slice(0, HOOK_STDERR_MAX_CHARS),
      })
      return
    }

    const stdout = new StreamCapture(STDOUT_LIMIT_BYTES)
    const stderr = new StreamCapture(STDERR_LIMIT_BYTES)
    child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk))

    let timedOut = false
    let spawnFailed = false
    let spawnMessage = ''
    let closeCode: number | null = null
    let settled = false

    const stopTimers = (): void => {
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer)
      signal.removeEventListener('abort', onAbort)
    }

    const kill = (): void => {
      try {
        child.kill('SIGKILL')
      } catch {
        // Already gone.
      }
    }

    const onAbort = (): void => kill()
    signal.addEventListener('abort', onAbort, { once: true })

    const timeoutTimer = setTimeout(() => {
      if (settled) return
      timedOut = true
      kill()
    }, definition.timeoutMs)

    child.on('error', (error: Error) => {
      // Async spawn failure (ENOENT and friends); `close` may never fire.
      spawnFailed = true
      spawnMessage = error.message
      finish()
    })
    child.on('close', (code) => {
      closeCode = code
      finish()
    })

    // EPIPE (a hook that never reads stdin) must not crash us; the exit code
    // and streams decide the outcome.
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(input))

    function finish(): void {
      if (settled) return
      settled = true
      stopTimers()
      const stderrText = stderr.text().slice(0, HOOK_STDERR_MAX_CHARS)
      if (spawnFailed) {
        resolve({
          hookId: definition.id,
          exitCode: null,
          timedOut: false,
          output: null,
          stderr: stderrText === '' ? `failed to spawn hook command: ${spawnMessage}` : stderrText,
        })
        return
      }
      if (timedOut || signal.aborted) {
        resolve({ hookId: definition.id, exitCode: null, timedOut, output: null, stderr: stderrText })
        return
      }
      resolve({
        hookId: definition.id,
        exitCode: closeCode ?? 0,
        timedOut: false,
        output: parseOutput(stdout.text()),
        stderr: stderrText,
      })
    }
  })
}

/** The node `child_process` implementation of the hooks port. */
export function createNodeHooksPort(): HooksPort {
  return {
    run,
  }
}
