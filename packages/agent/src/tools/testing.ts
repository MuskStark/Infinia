import { z } from 'zod'

import type { Tool, ToolContext, ToolResult } from './types.js'

/**
 * Test fixtures for the tool framework (S-02 spec examples, card R1.7): stand-in
 * tools shaped after builtin.md's contracts, one per permission posture. They
 * record invocations so tests can assert whether execution happened. Real
 * built-in tools arrive with R1.9/R1.10 — these never leave the test scope.
 */

/** Shared recorder passed to the fixture factories. */
export interface ToolRecorder {
  calls: string[]
  sawAbort?: boolean
}

export function makeRecorder(): ToolRecorder {
  return { calls: [] }
}

/** read-file stand-in: read+workspace — allowed outright under workspace-write (E3). */
export function makeReadFileTool(
  recorder: ToolRecorder = makeRecorder(),
  lines = 120,
): Tool<{ path: string }> {
  return {
    name: 'read-file',
    description: 'Read a text file from the workspace, wholly or by line range; images return base64.',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    async execute(input: { path: string }, _ctx: ToolContext): Promise<ToolResult> {
      recorder.calls.push(input.path)
      const content = Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n')
      return {
        ok: true,
        output: { kind: 'text', path: input.path, content, offsetLine: 1, totalLines: lines, truncated: false },
      }
    },
    target: (input) => input.path,
    summarize: (output) =>
      `read ${(output as { path: string }).path} (${(output as { totalLines: number }).totalLines} lines)`,
  }
}

/** run-command stand-in: execute+workspace → ask under workspace-write (E4/E6). */
export function makeRunCommandTool(recorder: ToolRecorder): Tool<{ command: string }> {
  return {
    name: 'run-command',
    description: 'Run a shell command in the workspace root and capture its output.',
    inputSchema: z.object({ command: z.string() }),
    capability: { effect: 'execute', scope: 'workspace' },
    async execute(input: { command: string }, _ctx: ToolContext): Promise<ToolResult> {
      recorder.calls.push(input.command)
      return {
        ok: true,
        output: { command: input.command, stdout: 'ok', stderr: '', exitCode: 0, truncated: false },
      }
    },
    target: (input) => input.command,
  }
}

/** write-file stand-in: write+workspace → deny under read-only (E5). */
export function makeWriteFileTool(recorder: ToolRecorder): Tool<{ path: string; content: string }> {
  return {
    name: 'write-file',
    description: 'Create or overwrite a text file in the workspace; missing parent directories are created.',
    inputSchema: z.object({ path: z.string(), content: z.string() }),
    capability: { effect: 'write', scope: 'workspace' },
    async execute(input: { path: string; content: string }, _ctx: ToolContext): Promise<ToolResult> {
      recorder.calls.push(input.path)
      return { ok: true, output: { path: input.path, addedLines: 1, removedLines: 0, diff: '' } }
    },
    target: (input) => input.path,
  }
}

/** Tool whose execute resolves only after the turn signal aborts (E10). */
export function makeAbortingTool(recorder: ToolRecorder): Tool<{ path: string }> {
  return {
    name: 'slow-tool',
    description: 'A tool that finishes only when cancelled.',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    async execute(input: { path: string }, ctx: ToolContext): Promise<ToolResult> {
      recorder.calls.push(input.path)
      if (ctx.signal.aborted) {
        recorder.sawAbort = true
        return { ok: true, output: 'already aborted' }
      }
      return await new Promise<ToolResult>((resolve) => {
        ctx.signal.addEventListener(
          'abort',
          () => {
            recorder.sawAbort = true
            resolve({ ok: true, output: 'late' })
          },
          { once: true },
        )
      })
    },
  }
}

/** Tool that never settles (R11: runner closes out CANCELLED once the grace lapses). */
export function makeHangingTool(recorder: ToolRecorder): Tool<{ path: string }> {
  return {
    name: 'hanging-tool',
    description: 'A tool that never returns.',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    execute(input: { path: string }): Promise<ToolResult> {
      recorder.calls.push(input.path)
      return new Promise<ToolResult>(() => {})
    },
  }
}

/** Tool that throws an uncaught TypeError (E12). */
export function makeCrashingTool(): Tool<{ path: string }> {
  return {
    name: 'crashing-tool',
    description: 'A tool that crashes.',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    async execute(): Promise<ToolResult> {
      throw new TypeError('boom')
    },
  }
}

/** Tool whose stdout exceeds the 32 KiB trim threshold, with a 200-char summary (E9/R9). */
export function makeBigOutputTool(): Tool<{ command: string }> {
  return {
    name: 'run-command',
    description: 'Run a shell command in the workspace root and capture its output.',
    inputSchema: z.object({ command: z.string() }),
    capability: { effect: 'execute', scope: 'workspace' },
    async execute(input: { command: string }, _ctx: ToolContext): Promise<ToolResult> {
      return {
        ok: true,
        output: { command: input.command, stdout: 'a'.repeat(40_000), stderr: '', exitCode: 0, truncated: true },
      }
    },
    target: (input) => input.command,
    summarize: () => `ran ${'a'.repeat(200)}`,
  }
}

/** Image-producing stand-in for read-file on a PNG (S-05 R13). */
export function makeImageTool(): Tool<{ path: string }> {
  return {
    name: 'read-file',
    description: 'Read a text file from the workspace.',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    async execute(input: { path: string }, _ctx: ToolContext): Promise<ToolResult> {
      return {
        ok: true,
        output: { kind: 'image', path: input.path, mediaType: 'image/png', contentBase64: 'QUJD' },
      }
    },
    target: (input) => input.path,
  }
}
