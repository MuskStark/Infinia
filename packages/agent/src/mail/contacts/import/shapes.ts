/**
 * The minimal stored shapes the import plan reads (specs/mail 概念
 * 联系人/标签): structural twins of the adapters' `ContactRecord` /
 * `TagRecord` documents so the engine stays free of the adapters layer.
 */

/** The contact facts the plan needs (the adapters' record carries `createdAt` too). */
export interface ImportExistingContact {
  id: number
  email: string
  nickname: string | null
  notes: string | null
  tagIds: number[]
  createdAt: string
}

/** The tag facts the plan needs. */
export interface ImportExistingTag {
  id: number
  name: string
}
