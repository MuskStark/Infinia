// Card R6.7 §2 acceptance (specs/mcp R22/R24, E20): only a completed step of
// an `mcp__<serverId>__<tool>` call whose `meta.ui.resourceUri` is a `ui://`
// string is an App binding. Failed calls, missing meta, foreign tools and
// malformed values all produce `null` — the card then stays a plain result.
import { describe, expect, it } from 'vitest'

import { appBindingOf } from './binding.js'
import type { ActivityStep } from '@infinia/v2-client'

function step(fields: Partial<ActivityStep>): Pick<ActivityStep, 'status' | 'tool' | 'meta'> {
  return {
    status: 'completed',
    tool: 'mcp__m1__analyze',
    meta: { ui: { resourceUri: 'ui://x/wizard' } },
    ...fields,
  } as Pick<ActivityStep, 'status' | 'tool' | 'meta'>
}

describe('appBindingOf (E20)', () => {
  it('a completed bound step yields serverId and resourceUri', () => {
    expect(appBindingOf(step({}))).toEqual({ serverId: 'm1', resourceUri: 'ui://x/wizard' })
  })

  it('a failed call never binds, even with meta', () => {
    expect(appBindingOf(step({ status: 'failed' }))).toBeNull()
  })

  it('a step without meta does not bind', () => {
    expect(appBindingOf(step({ meta: undefined }))).toBeNull()
  })

  it('a non-mcp tool does not bind', () => {
    expect(appBindingOf(step({ tool: 'read-file' }))).toBeNull()
  })

  it('a resourceUri without the ui:// prefix is ignored', () => {
    expect(appBindingOf(step({ meta: { ui: { resourceUri: 'https://x/wizard' } } }))).toBeNull()
  })

  it('a non-object meta does not bind', () => {
    expect(appBindingOf(step({ meta: 'ui://x/wizard' }))).toBeNull()
    expect(appBindingOf(step({ meta: ['ui://x/wizard'] }))).toBeNull()
  })

  it('an mcp tool whose server segment is malformed does not bind', () => {
    expect(appBindingOf(step({ tool: 'mcp__M1__analyze' }))).toBeNull()
  })
})
