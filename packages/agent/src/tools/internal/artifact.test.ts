import { describe, expect, it } from 'vitest'

import type { ArtifactPort, ArtifactSaveInput, ArtifactSaveResult } from '@infinia/v2-protocol'

import {
  DEFAULT_RESULT_BUDGET_BYTES,
  firstUtf8Bytes,
  modelFacingText,
  persistOverBudget,
  resultBudgetOf,
} from './artifact.js'

/**
 * Over-budget output persistence helpers (specs/tools/SPEC.md R22〔2026-12-04
 * 补〕, card 大结果落盘): budget resolution, the model-facing text rule
 * (image outputs have none), the `<persisted-output>` placeholder shape and
 * the never-fail-the-tool fallback. The runner-level behavior lives in
 * `runner-artifact.test.ts`.
 */

/** Recording fake port; `fail` makes `save` reject (write-layer failure). */
class FakeArtifactPort implements ArtifactPort {
  readonly calls: ArtifactSaveInput[] = []
  fail = false

  async save(input: ArtifactSaveInput): Promise<ArtifactSaveResult> {
    if (this.fail) throw new Error(`${'ARTIFACT_WRITE_FAILED'}: disk full`)
    this.calls.push(input)
    const text = typeof input.bytes === 'string' ? input.bytes : ''
    return {
      id: `artifacts/${input.sessionId}/${input.toolCallId}-${input.name}`,
      path: `artifacts/${input.sessionId}/${input.toolCallId}-${input.name}`,
      sizeBytes: new TextEncoder().encode(text).byteLength,
    }
  }
}

describe('resultBudgetOf', () => {
  it('defaults to the 32 KiB trim threshold', () => {
    expect(resultBudgetOf({})).toBe(DEFAULT_RESULT_BUDGET_BYTES)
    expect(DEFAULT_RESULT_BUDGET_BYTES).toBe(32_768)
  })

  it('uses the tool declaration when present', () => {
    expect(resultBudgetOf({ resultBudgetBytes: 30_000 })).toBe(30_000)
  })
})

describe('modelFacingText', () => {
  it('serializes object outputs like tools/result.ts does', () => {
    expect(modelFacingText({ a: 1 })).toBe('{"a":1}')
  })

  it('answers null for image-shaped outputs (no model-facing text)', () => {
    expect(modelFacingText({ mediaType: 'image/png', contentBase64: 'QUJD' })).toBeNull()
  })
})

describe('firstUtf8Bytes', () => {
  it('cuts at 2000 bytes without splitting a multi-byte character', () => {
    const text = 'ä'.repeat(3000) // 2 bytes each
    const head = firstUtf8Bytes(text, 2000)
    expect(new TextEncoder().encode(head).byteLength).toBe(2000)
    expect(head).toBe('ä'.repeat(1000))
  })
})

describe('persistOverBudget', () => {
  const big = 'a'.repeat(40_000)

  it('saves the full untrimmed text once and returns the placeholder', async () => {
    const port = new FakeArtifactPort()
    const placeholder = await persistOverBudget({
      artifacts: port,
      sessionId: 's_1',
      turnId: 't_1',
      callId: 'c_1',
      toolName: 'run-command',
      output: { stdout: big },
      budget: 30_000,
    })
    expect(port.calls).toHaveLength(1)
    expect(port.calls[0]).toMatchObject({ sessionId: 's_1', turnId: 't_1', toolCallId: 'c_1', name: 'run-command' })
    // The full text, not today's head+tail trim.
    expect(port.calls[0]?.bytes).toBe(JSON.stringify({ stdout: big }))
    expect(placeholder).toContain('<persisted-output>')
    // First 2000 BYTES of the model-facing text (it opens with `{"stdout":"`).
    expect(placeholder).toContain(`<summary>{"stdout":"${'a'.repeat(1989)}</summary>`)
    expect(placeholder).toMatch(/<omitted>\d+ bytes omitted<\/omitted>/)
    expect(placeholder).toContain('<artifact path="artifacts/s_1/c_1-run-command" size=')
    expect(placeholder).toContain("read it with run-command (e.g. `sed -n '1,200p' artifacts/s_1/c_1-run-command`) or read-file in parts")
    expect(placeholder?.endsWith('</persisted-output>')).toBe(true)
  })

  it('leaves under-budget output alone and never calls save', async () => {
    const port = new FakeArtifactPort()
    const placeholder = await persistOverBudget({
      artifacts: port,
      sessionId: 's_1',
      turnId: 't_1',
      callId: 'c_1',
      toolName: 'run-command',
      output: { stdout: 'small' },
      budget: 30_000,
    })
    expect(placeholder).toBeUndefined()
    expect(port.calls).toHaveLength(0)
  })

  it('falls back to undefined when the port throws (never fail the tool)', async () => {
    const port = new FakeArtifactPort()
    port.fail = true
    const placeholder = await persistOverBudget({
      artifacts: port,
      sessionId: 's_1',
      turnId: 't_1',
      callId: 'c_1',
      toolName: 'run-command',
      output: { stdout: big },
      budget: 30_000,
    })
    expect(placeholder).toBeUndefined()
  })

  it('is a no-op without a port', async () => {
    const placeholder = await persistOverBudget({
      artifacts: undefined,
      sessionId: 's_1',
      turnId: 't_1',
      callId: 'c_1',
      toolName: 'run-command',
      output: { stdout: big },
      budget: 30_000,
    })
    expect(placeholder).toBeUndefined()
  })
})
