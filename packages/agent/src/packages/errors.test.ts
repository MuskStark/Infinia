import { describe, expect, it } from 'vitest'

import { PACKAGE_ERROR_CODES, PackageError } from './errors.js'

/**
 * The error surface of specs/packages「接口」: one class, five stable codes,
 * plus the `PACKAGE_INVALID` reason and the offending entry path.
 */

describe('PackageError', () => {
  it('carries code, reason and path and stays a normal Error', () => {
    const error = new PackageError('PACKAGE_INVALID', 'bad package', 'ARCHIVE')
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('PackageError')
    expect(error.message).toBe('bad package')
    expect(error.code).toBe('PACKAGE_INVALID')
    expect(error.reason).toBe('ARCHIVE')
    expect(error.path).toBeUndefined()
    const withPath = new PackageError('PACKAGE_INVALID', 'bad entry', 'PATH_ESCAPE', 'a.sh')
    expect(withPath.path).toBe('a.sh')
  })

  it('exposes exactly the five codes of the spec, in order', () => {
    expect(PACKAGE_ERROR_CODES).toEqual([
      'PACKAGE_INVALID',
      'PACKAGE_INTEGRITY_FAILED',
      'PACKAGE_VERSION_CONFLICT',
      'PACKAGE_DEV_CONFLICT',
      'PACKAGE_NOT_FOUND',
    ])
  })
})
