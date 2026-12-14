import { z } from 'zod'

import { TASK_ERROR_CODES, TaskRegistryError } from '../../../tasks/index.js'
import type { TaskRegistrySource } from '../../../tasks/index.js'
import { capabilityOfCommand } from '../../internal/command-policy.js'
import type { Tool, ToolContext, ToolResult } from '../../types.js'
import type { ExecResult } from '@infinia/v2-protocol'

/**
 * The `run-command` tool (builtin.md, card R1.10): runs a shell command at
 * the workspace root through the injected exec port. The core performs no
 * process I/O of its own — killing the process tree on timeout, capping the
 * captured output and reporting spawn failures are the port implementation's
 * contract; this tool maps the port result onto the tool contract.
 */

export const RUN_COMMAND_DEFAULT_TIMEOUT_MS = 60_000
/** builtin.md: 1–600_000 ms, values outside the range clamp to the boundary. */
export const RUN_COMMAND_MAX_TIMEOUT_MS = 600_000
/** builtin.md: combined stdout+stderr cap handed to the port (1 MiB). */
export const RUN_COMMAND_OUTPUT_LIMIT_BYTES = 1_048_576
/**
 * builtin.md 契约字段〔2026-12-04 补〕: the tool's inline model budget
 * (SPEC.md R22) — over-budget model-facing text is persisted through the
 * runner's artifact port instead of being trimmed to head+tail.
 */
export const RUN_COMMAND_RESULT_BUDGET_BYTES = 30_000

/**
 * Environment whitelist (builtin.md): exactly these names may reach the
 * child process. The Windows-only additions are listed unconditionally — on
 * POSIX hosts the injected source simply carries none of them, so nothing
 * extra is sent and the core never has to inspect the host platform.
 */
const ENV_WHITELIST = [
  'PATH',
  'HOME',
  'LANG',
  'LC_ALL',
  'TZ',
  'TMPDIR',
  'SHELL',
  'SystemRoot',
  'COMSPEC',
  'PATHEXT',
] as const

export interface RunCommandToolOptions {
  /**
   * Host-side values the whitelist may pass through; keys outside the
   * whitelist are dropped, keys that are absent are simply not sent. The
   * core reads nothing from the host itself — the composition root is
   * expected to supply this record. Without it the child runs with an
   * empty environment.
   */
  execEnv?: Record<string, string> | undefined
  /**
   * Per-session background task registry (builtin.md「后台任务」〔2026-12-04
   * 补〕, card C33): `runInBackground` starts through it and returns the
   * task receipt immediately. Absent → background starts answer
   * `TASK_UNAVAILABLE` (foreground runs are unaffected).
   */
  tasks?: TaskRegistrySource | undefined
}

export const RunCommandInputSchema = z.strictObject({
  command: z.string().min(1),
  timeoutMs: z.number().int().optional(),
  /** builtin.md 〔2026-12-04 补〕: start in the session's background task registry. */
  runInBackground: z.boolean().optional(),
})
export type RunCommandInput = z.infer<typeof RunCommandInputSchema>

/** Wrong-field-name spellings for the command, renamed before validation (SPEC.md R19). */
const RUN_COMMAND_ALIASES = { cmd: 'command', script: 'command' } as const

export function createRunCommandTool(options: RunCommandToolOptions = {}): Tool<RunCommandInput> {
  /**
   * The background start (card C33): the per-session registry records the
   * task and spawns through the injected `BackgroundExecPort`; the tool
   * returns the receipt immediately. `timeoutMs` is ignored (the foreground
   * budget does not bound a background task). The turn's abort signal is
   * deliberately NOT passed on — cancelling the turn leaves the task running
   * (builtin.md).
   */
  const startBackground = (input: RunCommandInput, ctx: ToolContext): ToolResult => {
    const registry = options.tasks?.registryFor(ctx.sessionId)
    if (registry === undefined) {
      return {
        ok: false,
        error: {
          code: TASK_ERROR_CODES.unavailable,
          message: 'no background task registry is wired into this session (configuration error)',
        },
      }
    }
    const env: Record<string, string> = {}
    const source = options.execEnv ?? {}
    for (const name of ENV_WHITELIST) {
      const value = source[name]
      if (value !== undefined) env[name] = value
    }
    try {
      const started = registry.start({ toolCallId: ctx.callId, command: input.command, env, cwd: ctx.workspaceRoot })
      return { ok: true, output: { taskId: started.taskId, status: started.status, outputPath: started.outputPath } }
    } catch (error) {
      if (error instanceof TaskRegistryError) {
        return { ok: false, error: { code: error.code, message: error.message } }
      }
      throw error
    }
  }
  return {
    name: 'run-command',
    description:
      'Run a shell command in the workspace root and capture stdout, stderr and the exit code.',
    inputSchema: RunCommandInputSchema,
    aliases: RUN_COMMAND_ALIASES,
    capability: { effect: 'execute', scope: 'workspace' },
    // builtin.md 判定键〔2026-12-13 补〕: the key is the command string —
    // composite commands take the S-03 R9 per-subcommand flow.
    decisionKey: 'command',
    // builtin.md 契约字段〔2026-12-04 补〕: 30k inline budget (R22) and the
    // 600 s outer call timeout (R23). The runner arms the timeout; this
    // tool's own input clamp stays authoritative when it is smaller (the
    // port kills the process and the call reports COMMAND_TIMEOUT).
    resultBudgetBytes: RUN_COMMAND_RESULT_BUDGET_BYTES,
    timeoutMs: RUN_COMMAND_MAX_TIMEOUT_MS,
    // builtin.md「动态能力」〔2026-12-04 补〕/ SPEC.md R21: the strictest
    // sub-command decides — readonly compounds read, everything else execute.
    // card C33〔2026-12-04 补〕: a background start is ALWAYS judged execute —
    // its lifecycle escapes the turn, so the readonly analysis must not
    // auto-allow it, and it never declares concurrentSafe (R38 default).
    capabilityOf: (input) =>
      input.runInBackground === true
        ? { effect: 'execute', scope: 'workspace' }
        : capabilityOfCommand(input.command),
    async execute(input, ctx) {
      if (input.runInBackground === true) {
        return startBackground(input, ctx)
      }
      const requested = input.timeoutMs ?? RUN_COMMAND_DEFAULT_TIMEOUT_MS
      const timeoutMs = Math.min(RUN_COMMAND_MAX_TIMEOUT_MS, Math.max(1, requested))
      const env: Record<string, string> = {}
      const source = options.execEnv ?? {}
      for (const name of ENV_WHITELIST) {
        const value = source[name]
        if (value !== undefined) env[name] = value
      }
      // builtin.md 错例〔2026-12-13 补 · 代码审查〕: the read-only sandbox
      // prunes `exec.run` to a refusal (sandbox-ports.ts). A command judged
      // `read` passed the permission decision, so the refusal surfaces as the
      // runner's denied code with a clear message — never as a crash.
      let result: ExecResult
      try {
        result = await ctx.ports.exec.run(input.command, {
          cwd: ctx.workspaceRoot,
          env,
          timeoutMs,
          outputLimitBytes: RUN_COMMAND_OUTPUT_LIMIT_BYTES,
          signal: ctx.signal,
        })
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'PERMISSION_DENIED') {
          return {
            ok: false,
            error: {
              code: 'PERMISSION_DENIED',
              message: `the command "${input.command}" was not run: the read-only sandbox does not run commands`,
            },
          }
        }
        throw error
      }
      if (result.timedOut) {
        return {
          ok: false,
          error: {
            code: 'COMMAND_TIMEOUT',
            message: `the command "${input.command}" was terminated after hitting its ${String(timeoutMs)} ms timeout`,
          },
        }
      }
      if (result.exitCode === 127) {
        const detail = result.stderr.trim().slice(0, 200)
        return {
          ok: false,
          error: {
            code: 'COMMAND_NOT_FOUND',
            message: `the executable of "${input.command}" was not found${detail === '' ? '' : `: ${detail}`}`,
          },
        }
      }
      return {
        ok: true,
        output: {
          command: input.command,
          stdout: result.stdout,
          stderr: result.stderr,
          exitCode: result.exitCode,
          truncated: result.truncated,
        },
      }
    },
    target: (input) => input.command,
    summarize: (output) => {
      const shaped = output as { command?: unknown; exitCode?: unknown; taskId?: unknown }
      const command = typeof shaped.command === 'string' ? shaped.command : ''
      const exitCode = typeof shaped.exitCode === 'number' ? shaped.exitCode : 0
      if (typeof shaped.taskId === 'string') return `started task ${shaped.taskId}`
      return `ran ${command.slice(0, 100)} (exit ${String(exitCode)})`
    },
  }
}
