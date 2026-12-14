import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'

import type { UserRule } from '../permission/index.js'
import { ScriptedChatPort } from '../turn/testing.js'
import { defaultPermissionContext } from './permission-context.js'
import { MemoryLineStore } from './memory-store.js'
import { SessionLogService } from './service.js'
import { SessionService } from './service-orchestrator.js'
import type { SessionServiceOptions } from './session-wiring.js'

/**
 * R28 (S-07, card R6.4 §4): the session permission accessor exposes the four
 * facts the tool-runner decision consumes — computed exactly like the runner
 * wiring (effectiveSandbox / `policy ?? 'on-request'` / resolveRules /
 * mode) — and `null` for an unknown or disposed session.
 */

const RULES: readonly UserRule[] = [{ tool: 'mcp__m-1__split', decision: 'allow' }]

/** A minimal-but-valid options object (only `defaultSandbox` varies). */
function bareOptions(partial: Partial<SessionServiceOptions> = {}): SessionServiceOptions {
  const clock = new FakeClock(0)
  const store = new MemoryLineStore()
  return {
    logs: new SessionLogService({ store, clock }),
    store,
    chat: new ScriptedChatPort(clock, []),
    clock,
    publish: () => {},
    ...partial,
  }
}

function service(options: Partial<SessionServiceOptions> = {}): SessionService {
  return new SessionService(bareOptions(options))
}

describe('SessionService.sessionPermission (R28, card R6.4 §4)', () => {
  it('returns the runner-equivalent facts for a known session', async () => {
    const sessions = service({ rules: RULES, defaultSandbox: () => 'workspace-write' })
    const state = await sessions.createSession()
    const ctx = sessions.sessionPermission(state.id)
    expect(ctx).toEqual({
      sandbox: 'workspace-write', // the settings default, like effectiveSandbox
      policy: 'on-request',
      rules: RULES,
      mode: undefined, // never patched → like the runner's absent mode
    })
  })

  it('follows a session PATCH the way the re-read runner deps do', async () => {
    const sessions = service({ rules: RULES })
    const state = await sessions.createSession()
    await sessions.update(state.id, {
      sandbox: 'full-access',
      approvalPolicy: 'never',
      mode: 'plan',
    })
    expect(sessions.sessionPermission(state.id)).toEqual({
      sandbox: 'full-access',
      policy: 'never',
      rules: RULES,
      mode: 'plan',
    })
  })

  it('answers null for an unknown session and after removal', async () => {
    const sessions = service()
    expect(sessions.sessionPermission('s_missing')).toBeNull()
    const state = await sessions.createSession()
    await sessions.remove(state.id)
    expect(sessions.sessionPermission(state.id)).toBeNull()
  })
})

describe('defaultPermissionContext (R28 〔2026-12-11 修订〕 · 卡 R8.5)', () => {
  it('takes the settings default sandbox and fixes the remaining facts', () => {
    expect(defaultPermissionContext(bareOptions({ defaultSandbox: () => 'workspace-write' }))).toEqual({
      sandbox: 'workspace-write',
      policy: 'on-request',
      rules: [],
      mode: undefined,
    })
  })

  it('falls back to read-only when the option is absent or answers null', () => {
    expect(defaultPermissionContext(bareOptions())).toEqual({
      sandbox: 'read-only',
      policy: 'on-request',
      rules: [],
      mode: undefined,
    })
    expect(defaultPermissionContext(bareOptions({ defaultSandbox: () => null }))).toMatchObject({
      sandbox: 'read-only',
    })
  })

  it('is exposed through the orchestrator next to sessionPermission (R28 修订)', () => {
    const sessions = service({ defaultSandbox: () => 'full-access' })
    expect(sessions.defaultPermission()).toEqual({
      sandbox: 'full-access',
      policy: 'on-request',
      rules: [],
      mode: undefined,
    })
  })
})
