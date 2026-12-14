import { z } from 'zod'

import { FileChangeKindSchema } from '../events.js'

/**
 * Workspace resources (S-15 资源字段表「Workspace / TreeNode / WorkspaceFile /
 * FileChange / Diff」). One app-level root binding; path rules (relative,
 * no escape) are R16.
 */

export const WorkspaceSchema = z.strictObject({
  /** `null` = no root bound yet. */
  rootPath: z.string().nullable(),
  /** Root directory name; `null` while unbound. */
  name: z.string().nullable(),
})
export type Workspace = z.infer<typeof WorkspaceSchema>

export const TreeNodeKinds = ['file', 'dir'] as const
export const TreeNodeKindSchema = z.enum(TreeNodeKinds)
export type TreeNodeKind = (typeof TreeNodeKinds)[number]

export const TreeNodeSchema = z.strictObject({
  name: z.string(),
  /** Root-relative path, `/` separated. */
  path: z.string(),
  kind: TreeNodeKindSchema,
  /** Present on files. */
  sizeBytes: z.number().int().nonnegative().optional(),
  /** Present on dirs; children load lazily via `?path=`. */
  childCount: z.number().int().nonnegative().optional(),
})
export type TreeNode = z.infer<typeof TreeNodeSchema>

/** Preview kind: text/image/binary/too-large (the three preview states). */
export const WorkspaceFileKinds = ['text', 'image', 'binary', 'too-large'] as const
export const WorkspaceFileKindSchema = z.enum(WorkspaceFileKinds)
export type WorkspaceFileKind = (typeof WorkspaceFileKinds)[number]

export const WorkspaceFileSchema = z.strictObject({
  path: z.string(),
  kind: WorkspaceFileKindSchema,
  /** Present only when `kind` is `text`. */
  content: z.string().optional(),
  /**
   * Base64 image data (no `data:` prefix), present only when `kind` is
   * `image` and the file is within the inline limit — the image preview
   * payload the read-file route otherwise lacks (S-15 gap fix).
   */
  contentBase64: z.string().optional(),
  mediaType: z.string().optional(),
  sizeBytes: z.number().int().nonnegative(),
  /** True when content was cut off. */
  truncated: z.boolean(),
})
export type WorkspaceFile = z.infer<typeof WorkspaceFileSchema>

/** `status` matches the `file.changed` event kind (S-15 field table). */
export const FileChangeSchema = z.strictObject({
  path: z.string(),
  status: FileChangeKindSchema,
  /** Accumulated added lines. */
  additions: z.number().int().nonnegative(),
  /** Accumulated removed lines. */
  deletions: z.number().int().nonnegative(),
  /**
   * `true` = a baseline copy exists (the file existed before the session's
   * first change), `false` = the file was created by the session (S-15
   * R32/R34, card 工作区快照). Present when a snapshot view backs the list.
   */
  baseline: z.boolean().optional(),
})
export type FileChange = z.infer<typeof FileChangeSchema>

export const DiffSchema = z.strictObject({
  path: z.string(),
  /** Unified diff text. */
  diff: z.string(),
  truncated: z.boolean(),
})
export type Diff = z.infer<typeof DiffSchema>

/** PUT /workspace body — rebinding keeps existing sessions (R17). */
export const BindWorkspaceBodySchema = z.strictObject({
  rootPath: z.string(),
})
export type BindWorkspaceBody = z.infer<typeof BindWorkspaceBodySchema>

/** POST /workspace/revert body — omitting `path` reverts everything (R18). */
export const RevertBodySchema = z.strictObject({
  path: z.string().optional(),
})
export type RevertBody = z.infer<typeof RevertBodySchema>
