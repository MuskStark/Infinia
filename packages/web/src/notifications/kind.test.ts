// Notification producer kind (S-14 R13 + 〔2026-12-03 收尾卡〕): the wire
// now carries an optional `kind` (approval | runFailed | info); consumers
// prefer it and fall back to the legacy title-based classification when a
// row or frame predates the field.
import { describe, expect, it } from 'vitest'

import { notificationKindOf } from './kind.js'

describe('notificationKindOf', () => {
  it('prefers the wire kind over the title', () => {
    expect(notificationKindOf({ kind: 'approval', title: 'Totally not an approval' })).toBe('approval')
    expect(notificationKindOf({ kind: 'runFailed', title: 'Approval required' })).toBe('runFailed')
  })

  it('maps kind "info" to other (in-app only, never a system notification)', () => {
    expect(notificationKindOf({ kind: 'info', title: 'Approval required' })).toBe('other')
    expect(notificationKindOf({ kind: 'info', title: 'Skills reloaded' })).toBe('other')
  })

  it('falls back to the title classification when kind is absent (legacy rows)', () => {
    expect(notificationKindOf({ title: 'Approval required' })).toBe('approval')
    expect(notificationKindOf({ title: 'Run failed' })).toBe('runFailed')
    expect(notificationKindOf({ title: 'Skills reloaded' })).toBe('other')
  })

  it('an unknown kind string degrades to the title fallback', () => {
    expect(notificationKindOf({ kind: 'urgent' as 'approval', title: 'Run failed' })).toBe('runFailed')
    expect(notificationKindOf({ kind: 'urgent' as 'approval', title: 'Hello' })).toBe('other')
  })
})
