import type { CliIo } from './serve.js'

/**
 * Test utility (card R4.1): a capturing {@link CliIo} that records stdout
 * and stderr lines and reports non-interactive. Lives outside `*.test.ts`
 * so importing it does not re-register another file's test suites.
 */
export function captureIo(): CliIo & { lines: string[]; errors: string[] } {
  const lines: string[] = []
  const errors: string[] = []
  return {
    lines,
    errors,
    out: (line) => lines.push(line),
    err: (line) => errors.push(line),
    interactive: false,
  }
}
