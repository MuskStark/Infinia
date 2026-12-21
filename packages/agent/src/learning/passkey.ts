import { LearningError } from '@infinia/v2-protocol'

/**
 * The PASSKEY normalization (specs/happylearning R5): a whole cookie string
 * copied from the browser becomes the `Cookie` header value plus the
 * `m0biletoken` value the platform authenticates with. The name carries the
 * digit zero (`m` followed by `0`); the value is a secret and never appears
 * in a log or an error message (R7).
 */

/** The normalized PASSKEY: the `Cookie` header value and the token inside it. */
export interface NormalizedPasskey {
  /** The trimmed, `; `-joined cookie string sent as the `Cookie` header (R3/R5). */
  cookie: string
  /** The `m0biletoken` value, verbatim from the copied string. */
  token: string
}

/** The cookie segment the platform authenticates with; the third character is the digit zero. */
export const LEARNING_TOKEN_COOKIE_NAME = 'm0biletoken'

/**
 * Normalizes a copied cookie string into the PASSKEY (specs/happylearning
 * R5): trims it, strips a case-insensitive `Cookie:` prefix, splits on `;`,
 * trims and drops the empty segments and joins the rest with `; `. The
 * token is the value of the first segment named `m0biletoken`
 * (case-insensitive, split at the first `=`, value verbatim); when no
 * segment carries a non-empty token value the normalization refuses with
 * PASSKEY_MISSING_TOKEN.
 */
export function normalizePasskey(raw: string): NormalizedPasskey {
  const text = raw.trim().replace(/^cookie:/i, '')
  const segments = text
    .split(';')
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '')
  let token: string | null = null
  for (const segment of segments) {
    const separator = segment.indexOf('=')
    if (separator < 0) continue
    if (segment.slice(0, separator).trim().toLowerCase() !== LEARNING_TOKEN_COOKIE_NAME) continue
    const value = segment.slice(separator + 1)
    if (value !== '') {
      token = value
      break
    }
  }
  if (token === null) {
    throw new LearningError('PASSKEY_MISSING_TOKEN', `the PASSKEY carries no ${LEARNING_TOKEN_COOKIE_NAME} cookie value`)
  }
  return { cookie: segments.join('; '), token }
}
