import { describe, expect, it } from 'vitest'

import {
  AttachmentSchema,
  BindWorkspaceBodySchema,
  DiffSchema,
  FileChangeSchema,
  RevertBodySchema,
  TreeNodeSchema,
  WorkspaceFileSchema,
  WorkspaceSchema,
} from './index.js'

// S-15 resource field tables for Workspace / TreeNode / WorkspaceFile /
// FileChange / Diff / Attachment, with R17/R18 body shapes.

describe('WorkspaceSchema', () => {
  it('accepts a bound workspace', () => {
    expect(WorkspaceSchema.safeParse({ rootPath: '/tmp/ws', name: 'ws' }).success).toBe(true)
  })

  it('accepts the unbound state (both fields null)', () => {
    expect(WorkspaceSchema.safeParse({ rootPath: null, name: null }).success).toBe(true)
    expect(WorkspaceSchema.safeParse({ rootPath: null }).success).toBe(false)
  })
})

describe('TreeNodeSchema', () => {
  it('accepts a dir with childCount and a file with sizeBytes', () => {
    expect(
      TreeNodeSchema.safeParse({ name: 'src', path: 'src', kind: 'dir', childCount: 2 }).success,
    ).toBe(true)
    expect(
      TreeNodeSchema.safeParse({ name: 'a.ts', path: 'src/a.ts', kind: 'file', sizeBytes: 120 })
        .success,
    ).toBe(true)
  })

  it('rejects unknown kinds', () => {
    expect(TreeNodeSchema.safeParse({ name: 'x', path: 'x', kind: 'symlink' }).success).toBe(false)
  })
})

describe('WorkspaceFileSchema', () => {
  it('accepts a truncated text file with content', () => {
    expect(
      WorkspaceFileSchema.safeParse({
        path: 'README.md',
        kind: 'text',
        content: '# hi',
        mediaType: 'text/markdown',
        sizeBytes: 5,
        truncated: false,
      }).success,
    ).toBe(true)
    expect(
      WorkspaceFileSchema.safeParse({ path: 'big.bin', kind: 'too-large', sizeBytes: 9e6, truncated: true })
        .success,
    ).toBe(true)
  })

  it('requires sizeBytes and truncated (both non-optional)', () => {
    expect(WorkspaceFileSchema.safeParse({ path: 'a', kind: 'binary' }).success).toBe(false)
  })

  it('accepts an image file carrying the base64 preview payload (S-15)', () => {
    expect(
      WorkspaceFileSchema.safeParse({
        path: 'logo.png',
        kind: 'image',
        mediaType: 'image/png',
        contentBase64: 'aGVsbG8=',
        sizeBytes: 5,
        truncated: false,
      }).success,
    ).toBe(true)
  })

  it('rejects a non-string contentBase64', () => {
    expect(
      WorkspaceFileSchema.safeParse({
        path: 'logo.png',
        kind: 'image',
        contentBase64: 42,
        sizeBytes: 5,
        truncated: false,
      }).success,
    ).toBe(false)
  })
})

describe('FileChangeSchema', () => {
  it('accepts the three statuses matching file.changed kinds', () => {
    expect(
      FileChangeSchema.safeParse({
        path: 'a.ts',
        status: 'modified',
        additions: 3,
        deletions: 1,
        baseline: true,
      }).success,
    ).toBe(true)
    // `baseline` is optional (S-15 field table: 可选) and must be boolean.
    expect(
      FileChangeSchema.safeParse({ path: 'a.ts', status: 'modified', additions: 3, deletions: 1 })
        .success,
    ).toBe(true)
    expect(
      FileChangeSchema.safeParse({
        path: 'a.ts',
        status: 'modified',
        additions: 3,
        deletions: 1,
        baseline: 'new',
      }).success,
    ).toBe(false)
    expect(
      FileChangeSchema.safeParse({ path: 'b.ts', status: 'renamed', additions: 0, deletions: 0 })
        .success,
    ).toBe(false)
  })
})

describe('DiffSchema', () => {
  it('accepts a unified diff payload', () => {
    expect(
      DiffSchema.safeParse({ path: 'a.ts', diff: '--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b\n', truncated: false })
        .success,
    ).toBe(true)
    expect(DiffSchema.safeParse({ path: 'a.ts', truncated: false }).success).toBe(false)
  })
})

describe('BindWorkspaceBodySchema', () => {
  it('accepts the E18 request shape', () => {
    expect(BindWorkspaceBodySchema.safeParse({ rootPath: '/no/such/dir' }).success).toBe(true)
    expect(BindWorkspaceBodySchema.safeParse({}).success).toBe(false)
  })
})

describe('RevertBodySchema', () => {
  it('accepts both the targeted and the whole revert (R18)', () => {
    expect(RevertBodySchema.safeParse({ path: 'a.ts' }).success).toBe(true)
    expect(RevertBodySchema.safeParse({}).success).toBe(true)
  })
})

describe('AttachmentSchema', () => {
  it('accepts an uploaded file record', () => {
    expect(
      AttachmentSchema.safeParse({
        id: 'at_1',
        name: '截图.png',
        sizeBytes: 2048,
        mediaType: 'image/png',
      }).success,
    ).toBe(true)
    expect(AttachmentSchema.safeParse({ id: 'at_1', name: 'x' }).success).toBe(false)
  })
})
