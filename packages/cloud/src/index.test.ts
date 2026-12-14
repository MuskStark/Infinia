import { describe, expect, it } from 'vitest'

import { CLOUD_PACKAGE_NAME } from './index.js'

describe('@infinia/v2-cloud public surface', () => {
  it('exports its package name (skeleton smoke test)', () => {
    expect(CLOUD_PACKAGE_NAME).toBe('@infinia/v2-cloud')
  })
})
