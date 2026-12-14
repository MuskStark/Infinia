import { z } from 'zod'

/**
 * Cross-resource HTTP contracts (S-15 全局约定): the list envelope for every
 * collection route and the error envelope for every failure.
 */

/**
 * Every collection route answers `{ items, nextCursor }`; `nextCursor` is an
 * opaque string the client echoes back untouched, `null` means end of list.
 */
export function ListEnvelopeSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({
    items: z.array(item),
    nextCursor: z.string().nullable(),
  })
}

/** Decoded form of any collection route response. */
export interface ListEnvelope<T> {
  items: T[]
  nextCursor: string | null
}

/** `details` carries field-level info; S-15 uses `details.path` for offenders. */
export const ErrorDetailsSchema = z.record(z.string(), z.unknown())

/**
 * Failure body of every route: `{ "error": { "code", "message", "details" } }`.
 * `code` names a code from the S-15 table (`ErrorCode` stays a plain string,
 * see `../errors.ts`), `message` is an English developer message. Deliberately
 * not strict: its job is extracting code/message, so unknown extra keys are
 * stripped instead of failing the parse.
 */
export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: ErrorDetailsSchema.optional(),
  }),
})

export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>
