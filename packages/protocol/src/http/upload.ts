import { z } from 'zod'

/**
 * Attachment resource (S-15 资源字段表「Attachment」) — a file uploaded via
 * POST /uploads before being referenced by a message.
 */
export const AttachmentSchema = z.strictObject({
  id: z.string(),
  /** Original file name. */
  name: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  mediaType: z.string(),
})
export type Attachment = z.infer<typeof AttachmentSchema>
