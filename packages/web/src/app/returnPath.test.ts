// Where 「← 返回」 in the settings points (specs/web/SPEC.md R138). On the way
// to the settings the main shell renders once more with the new location
// before it unmounts; that render must not overwrite the way back — on the
// real app 返回 then pointed back into the settings and did nothing.
import { beforeEach, describe, expect, it } from 'vitest'

import { rememberReturnPath, returnPath } from './returnPath.js'

describe('returnPath (R138)', () => {
  beforeEach(() => sessionStorage.clear())

  it('records main-shell pages with their query', () => {
    rememberReturnPath('/sessions/s_1')
    expect(returnPath()).toBe('/sessions/s_1')
    rememberReturnPath('/workflows?x=1')
    expect(returnPath()).toBe('/workflows?x=1')
    rememberReturnPath('/')
    expect(returnPath()).toBe('/')
  })

  it.each(['/settings/general', '/settings/mcp?server=p_1', '/setup'])(
    'never records the non-shell route %s',
    (route) => {
      rememberReturnPath('/sessions/s_1')
      rememberReturnPath(route)
      expect(returnPath()).toBe('/sessions/s_1')
    },
  )
})
