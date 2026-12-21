/**
 * Message validation and recipient normalisation (specs/mail R17, R19, E4,
 * E9): the rules that run before anything persists. One violation wins and
 * comes back as the discriminated union the server maps onto its error
 * codes; the engine itself never throws. Pure string work — no I/O.
 */

/** The validation failures of one outgoing message, first violation wins. */
export type MessageValidationError =
  | { kind: 'SUBJECT_REQUIRED' }
  | { kind: 'HEADER_LINE_BREAK'; field: 'subject' | 'to' | 'cc' | 'bcc' }
  | { kind: 'RECIPIENTS_REQUIRED' }
  | { kind: 'MESSAGE_BODY_REQUIRED' }

/** The raw fields one message validates against (specs/mail R17). */
export interface RawMessageInput {
  subject: string
  to: readonly string[]
  cc: readonly string[]
  bcc: readonly string[]
  text: string
  html: string
}

const CARRIAGE_OR_LINE_BREAK = /(?:\r|\n)/

/**
 * Validates one message (R17): subject required; CR/LF anywhere in the
 * subject or a recipient class is the header-injection guard naming the
 * field; at least one recipient; a plain text or an HTML body.
 */
export function validateMessage(input: RawMessageInput): MessageValidationError | null {
  if (input.subject.trim() === '') return { kind: 'SUBJECT_REQUIRED' }
  if (CARRIAGE_OR_LINE_BREAK.test(input.subject)) {
    return { kind: 'HEADER_LINE_BREAK', field: 'subject' }
  }
  for (const field of ['to', 'cc', 'bcc'] as const) {
    if (input[field].some((value) => CARRIAGE_OR_LINE_BREAK.test(value))) {
      return { kind: 'HEADER_LINE_BREAK', field }
    }
  }
  if (
    normaliseAddresses(input.to).length === 0 &&
    normaliseAddresses(input.cc).length === 0 &&
    normaliseAddresses(input.bcc).length === 0
  ) {
    return { kind: 'RECIPIENTS_REQUIRED' }
  }
  if (input.text.trim() === '' && input.html.trim() === '') {
    return { kind: 'MESSAGE_BODY_REQUIRED' }
  }
  return null
}

/**
 * Recipient normalisation (R19, E9): trims, drops empties, de-duplicates
 * case-insensitively keeping the lexicographically smallest original
 * spelling, and sorts case-insensitively.
 */
export function normaliseAddresses(values: readonly string[]): string[] {
  const smallest = new Map<string, string>()
  for (const raw of values) {
    const value = raw.trim()
    if (value === '') continue
    const key = value.toLowerCase()
    const current = smallest.get(key)
    if (current === undefined || value < current) smallest.set(key, value)
  }
  return [...smallest.values()].sort((left, right) => {
    const leftKey = left.toLowerCase()
    const rightKey = right.toLowerCase()
    if (leftKey !== rightKey) return leftKey < rightKey ? -1 : 1
    return left < right ? -1 : left > right ? 1 : 0
  })
}

/**
 * Removes the addresses already present in `to` from `cc` (E9: cc minus to,
 * compared case-insensitively) and normalises the rest.
 */
export function ccMinusTo(cc: readonly string[], to: readonly string[]): string[] {
  const toKeys = new Set(to.map((value) => value.trim().toLowerCase()))
  return normaliseAddresses(cc.filter((value) => !toKeys.has(value.trim().toLowerCase())))
}
