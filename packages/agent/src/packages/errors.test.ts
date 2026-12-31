import { describe, expect, it } from 'vitest'

import { PACKAGE_ERROR_CODES, PackageError } from './errors.js'

/**
 * The error surface of specs/packages「接口」: one class, the stable codes of
 * the spec (five plus the R12 `PACKAGE_INSTALL_INCOMPLETE`〔2026-12-30 补 ·
 * 安全审查〕), plus the `PACKAGE_INVALID` reason and the offending entry path.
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

  it('carries a cause for errors wrapping an fs failure', () => {
    const cause = new Error('remove refused')
    const error = new PackageError('PACKAGE_INSTALL_INCOMPLETE', 'partial state', undefined, undefined, { cause })
    expect(error.cause).toBe(cause)
  })

  it('exposes exactly the codes of the spec, in order', () => {
    expect(PACKAGE_ERROR_CODES).toEqual([
      'PACKAGE_INVALID',
      'PACKAGE_INTEGRITY_FAILED',
      'PACKAGE_VERSION_CONFLICT',
      'PACKAGE_DEV_CONFLICT',
      'PACKAGE_NOT_FOUND',
      'PACKAGE_INSTALL_INCOMPLETE',
    ])
  })
})
