import { describe, expect, it } from 'vitest'

import { ApprovalRequestSchema, ApprovalResolutionSchema } from './misc.js'

/**
 * S-07 R17〔2026-12-03 补〕: the negotiation port carries the approval
 * `kind`/`form` request extras and returns the elicitation form values on the
 * resolution, so the HTTP resolve body reaches the sampling/elicitation
 * handlers through `PermissionBroker`. Both additions are optional — the
 * pre-existing tool-approval shape stays valid untouched.
 */
describe('PermissionBroker schemas (S-07 R17 补)', () => {
  it('accepts kind and form on the approval request', () => {
    const parsed = ApprovalRequestSchema.parse({
      approvalId: 'a_1',
      callId: 'form_1',
      title: 'Form request from MCP server "echo"',
      reason: 'the MCP server asks you to fill in a form',
      options: ['allow-once', 'deny'],
      kind: 'form',
      form: {
        message: 'GitHub username?',
        requestedSchema: { type: 'object', properties: { name: { type: 'string' } } },
      },
    })
    expect(parsed.kind).toBe('form')
    expect(parsed.form?.message).toBe('GitHub username?')
  })

  it('keeps the bare tool-approval request valid without the extras', () => {
    const parsed = ApprovalRequestSchema.parse({
      approvalId: 'a_2',
      callId: 'c_1',
      title: 'Run command',
      command: 'npm test',
      reason: 'execute/outside requires approval under workspace-write',
      options: ['allow-once', 'allow-always', 'deny'],
    })
    expect(parsed.kind).toBeUndefined()
    expect(parsed.form).toBeUndefined()
  })

  it('rejects an unknown kind value on the request', () => {
    expect(() =>
      ApprovalRequestSchema.parse({
        approvalId: 'a_3',
        callId: 'c_2',
        title: 'x',
        reason: 'y',
        options: ['allow-once', 'deny'],
        kind: 'secret',
      }),
    ).toThrow()
  })

  it('carries the App-initiated call input on kind:"app" (S-07 R28/E22)', () => {
    const parsed = ApprovalRequestSchema.parse({
      approvalId: 'a_20',
      callId: 'app_1',
      title: 'Excel 拆分 asks to run split',
      reason: 'the Excel App calls a write-effect tool',
      options: ['allow-once', 'deny'],
      kind: 'app',
      input: { plan: { source: 'orders.xlsx' } },
    })
    expect(parsed.kind).toBe('app')
    expect(parsed.input).toEqual({ plan: { source: 'orders.xlsx' } })
  })

  it('keeps the request valid without input', () => {
    const parsed = ApprovalRequestSchema.parse({
      approvalId: 'a_4',
      callId: 'c_4',
      title: 'Run command',
      reason: 'execute/outside requires approval',
      options: ['allow-once', 'deny'],
    })
    expect(parsed.input).toBeUndefined()
  })

  it('carries the form values on the resolution', () => {
    const parsed = ApprovalResolutionSchema.parse({
      decision: 'allow-once',
      by: 'user',
      form: { name: 'octocat', stars: 3, verified: true },
    })
    expect(parsed.form).toEqual({ name: 'octocat', stars: 3, verified: true })
  })

  it('keeps a bare deny resolution valid without form', () => {
    const parsed = ApprovalResolutionSchema.parse({ decision: 'deny', by: 'timeout' })
    expect(parsed.form).toBeUndefined()
  })

  it('rejects a resolution form value outside the flat scalar union', () => {
    expect(() =>
      ApprovalResolutionSchema.parse({
        decision: 'allow-once',
        by: 'user',
        form: { nested: { deep: 1 } },
      }),
    ).toThrow()
  })
})
