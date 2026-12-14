/**
 * Error code table and HTTP status mapping (plan §3.2).
 *
 * §3.2 defines code namespaces plus a few exact codes, not a closed set; spec
 * S-15 owns the full code list, so `ErrorCode` stays a string until then.
 */
export const ErrorCodes = [
  'UNAUTHORIZED',
  'SESSION_BUSY',
  'RATE_LIMITED',
  'BUDGET_EXHAUSTED',
  'PROJECT_NOT_FOUND',
  'PROJECT_DIRECTORY_INVALID',
  'PROJECT_DIRECTORY_DUPLICATE',
  'PROJECT_NOT_EMPTY',
  'UNPROCESSABLE_NO_PROJECT',
] as const

export type ErrorCode = string

interface StatusRule {
  exact?: string
  prefix?: string
  suffix?: string
  status: number
}

/** One row per §3.2 table entry; first match wins. */
const STATUS_RULES: readonly StatusRule[] = [
  { exact: 'UNAUTHORIZED', status: 401 },
  { prefix: 'INVALID_', status: 400 },
  { prefix: 'FORBIDDEN_', status: 403 },
  { suffix: '_NOT_FOUND', status: 404 },
  { suffix: '_CONFLICT', status: 409 },
  // S-15 R51〔2026-12-05 补〕: the add-model route's duplicate id (no
  // `_CONFLICT` suffix, so the suffix rule alone cannot catch it).
  { exact: 'MODEL_ALREADY_EXISTS', status: 409 },
  { exact: 'SESSION_BUSY', status: 409 },
  // specs/projects (card P1): R2's duplicate directory is a conflict, R7's
  // non-empty project is one too, and R1's unusable directory is the same
  // "resource cannot be processed" class as UNPROCESSABLE_WORKSPACE_ROOT
  // (422). `PROJECT_NOT_FOUND` rides the `_NOT_FOUND` suffix rule and
  // `UNPROCESSABLE_NO_PROJECT` the `UNPROCESSABLE_` prefix rule.
  { exact: 'PROJECT_DIRECTORY_DUPLICATE', status: 409 },
  { exact: 'PROJECT_NOT_EMPTY', status: 409 },
  { exact: 'PROJECT_DIRECTORY_INVALID', status: 422 },
  { prefix: 'UNPROCESSABLE_', status: 422 },
  { exact: 'RATE_LIMITED', status: 429 },
  { exact: 'BUDGET_EXHAUSTED', status: 429 },
  { prefix: 'UPSTREAM_', status: 502 },
  // S-07 MCP Apps (〔2026-12-10〕, cards R6.4/R6.5): the codes the MCP server
  // service raises for the R28 App forwarding, the R29 resource read and the
  // R31 builtin records. The `*_NOT_FOUND` / `*_CONFLICT` members of the same
  // set (APPROVAL_*, SESSION_NOT_FOUND, RESOURCE_NOT_FOUND) ride the suffix
  // rules above; PERMISSION_DENIED has no prefix rule (only FORBIDDEN_).
  { exact: 'MCP_SERVER_BUILTIN', status: 409 },
  { exact: 'PERMISSION_DENIED', status: 403 },
  { exact: 'RESOURCE_UNSUPPORTED', status: 415 },
  // Account and store (specs/account S-24, specs/store S-12, card R10): the
  // codes whose shape does not ride a namespace rule. `PACKAGE_INVALID` reads
  // as a prefix rule but is spelled without the `INVALID_` prefix; the OAuth
  // grant-type refusal is a 400 by RFC 6749 §5.2; a suspended package and a
  // version clash are conflicts; the signature refusal is an upstream
  // failure of the store; oversized uploads are 413.
  { exact: 'PACKAGE_INVALID', status: 400 },
  // A package whose bytes do not match the signed catalog entry (S-12 E9).
  { exact: 'PACKAGE_INTEGRITY_FAILED', status: 422 },
  { exact: 'UNSUPPORTED_GRANT_TYPE', status: 400 },
  { exact: 'PACKAGE_SUSPENDED', status: 409 },
  { exact: 'PAYLOAD_TOO_LARGE', status: 413 },
  { exact: 'STORE_SIGNATURE_INVALID', status: 502 },
  // Webhook triggers (specs/runs R17〔2026-12-14 补〕, card W1): the inbound
  // hook's signature refusal is an auth failure (401, no UNAUTHORIZED alias);
  // an unknown or disabled trigger rides the `_NOT_FOUND` suffix rule above.
  { exact: 'WEBHOOK_SIGNATURE_INVALID', status: 401 },
]

/** Map an error code to its HTTP status; anything outside the table gets 500. */
export function httpStatusOf(code: ErrorCode): number {
  for (const rule of STATUS_RULES) {
    if (rule.exact !== undefined) {
      if (code === rule.exact) return rule.status
    } else if (rule.prefix !== undefined) {
      if (code.startsWith(rule.prefix)) return rule.status
    } else if (rule.suffix !== undefined && code.endsWith(rule.suffix)) {
      return rule.status
    }
  }
  return 500
}
