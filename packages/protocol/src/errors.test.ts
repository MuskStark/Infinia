import { describe, expect, it } from 'vitest'
import { ErrorCodes, httpStatusOf } from './errors.js'

/** One representative code per §3.2 table row → expected HTTP status. */
const TABLE: ReadonlyArray<[string, number]> = [
  ['INVALID_INPUT', 400],
  ['UNAUTHORIZED', 401],
  ['FORBIDDEN_SANDBOX_ESCALATION', 403],
  ['SESSION_NOT_FOUND', 404],
  ['PROVIDER_CONFLICT', 409],
  ['SESSION_BUSY', 409],
  ['UNPROCESSABLE_INPUT', 422],
  ['RATE_LIMITED', 429],
  ['BUDGET_EXHAUSTED', 429],
  ['UPSTREAM_MODEL', 502],
]

/** specs/projects (card P1): the project codes and their HTTP statuses. */
const PROJECT_TABLE: ReadonlyArray<[string, number]> = [
  ['PROJECT_NOT_FOUND', 404],
  ['PROJECT_DIRECTORY_INVALID', 422],
  ['PROJECT_DIRECTORY_DUPLICATE', 409],
  ['PROJECT_NOT_EMPTY', 409],
  ['UNPROCESSABLE_NO_PROJECT', 422],
]

/**
 * specs/account (S-24) and specs/store (S-12 / S-13), card R10: the codes
 * whose namespace prefix or suffix would give the wrong status, plus one
 * representative per namespace rule the two specs lean on.
 */
const ACCOUNT_STORE_TABLE: ReadonlyArray<[string, number]> = [
  ['PACKAGE_INVALID', 400],
  ['PACKAGE_INTEGRITY_FAILED', 422],
  ['UNSUPPORTED_GRANT_TYPE', 400],
  ['PACKAGE_SUSPENDED', 409],
  ['PAYLOAD_TOO_LARGE', 413],
  ['STORE_SIGNATURE_INVALID', 502],
  ['INVALID_REDIRECT_URI', 400],
  ['INVALID_GRANT', 400],
  ['INVALID_CREDENTIALS', 400],
  ['EMAIL_CONFLICT', 409],
  ['PACKAGE_VERSION_CONFLICT', 409],
  ['PACKAGE_DEV_CONFLICT', 409],
  ['ACCOUNT_CONFLICT', 409],
  ['FORBIDDEN_ORIGIN', 403],
  ['FORBIDDEN_PUBLISHER_REQUIRED', 403],
  ['FORBIDDEN_NOT_OWNER', 403],
  ['DEVICE_NOT_FOUND', 404],
  ['VERSION_NOT_FOUND', 404],
  ['UNPROCESSABLE_MAIL_UNCONFIGURED', 422],
  ['UNPROCESSABLE_CLOUD_UNCONFIGURED', 422],
  ['UPSTREAM_STORE_FAILED', 502],
  ['UPSTREAM_MAIL_FAILED', 502],
]

/**
 * specs/runs (S-11 R17〔2026-12-14 补〕), card W1: the webhook inbound codes —
 * the signature refusal must be 401 (it would otherwise fall through to 500),
 * the unknown/disabled trigger rides the `_NOT_FOUND` suffix rule.
 */
const WEBHOOK_TABLE: ReadonlyArray<[string, number]> = [
  ['WEBHOOK_SIGNATURE_INVALID', 401],
  ['WEBHOOK_NOT_FOUND', 404],
]

describe('httpStatusOf', () => {
  it.each(TABLE)('maps %s to %i', (code, status) => {
    expect(httpStatusOf(code)).toBe(status)
  })

  it.each(PROJECT_TABLE)('maps the project code %s to %i (specs/projects)', (code, status) => {
    expect(httpStatusOf(code)).toBe(status)
  })

  it.each(ACCOUNT_STORE_TABLE)('maps the account/store code %s to %i (specs/account, specs/store)', (code, status) => {
    expect(httpStatusOf(code)).toBe(status)
  })

  it.each(WEBHOOK_TABLE)('maps the webhook code %s to %i (specs/runs R17)', (code, status) => {
    expect(httpStatusOf(code)).toBe(status)
  })

  it('returns 500 for codes outside the table', () => {
    expect(httpStatusOf('MYSTERY_CODE')).toBe(500)
    expect(httpStatusOf('')).toBe(500)
  })
})

describe('ErrorCodes', () => {
  it('lists the exact codes named in §3.2 plus the specs/projects codes', () => {
    expect([...ErrorCodes]).toEqual([
      'UNAUTHORIZED',
      'SESSION_BUSY',
      'RATE_LIMITED',
      'BUDGET_EXHAUSTED',
      'PROJECT_NOT_FOUND',
      'PROJECT_DIRECTORY_INVALID',
      'PROJECT_DIRECTORY_DUPLICATE',
      'PROJECT_NOT_EMPTY',
      'UNPROCESSABLE_NO_PROJECT',
    ])
  })
})
