import { describe, expect, it } from 'vitest'

import { CreateProjectBodySchema, ProjectSchema, UpdateProjectBodySchema } from './index.js'

// specs/projects resource + bodies (card P1): the E1 resource shape and the
// strict body rules of the route table (R6's `directory` rejection rides the
// strict schemas).

const E1_PROJECT = {
  id: 'p_01',
  name: 'proj-a',
  directory: '/tmp/proj-a',
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-01T08:00:00Z',
} as const

describe('ProjectSchema', () => {
  it('accepts the E1 created project', () => {
    const parsed = ProjectSchema.safeParse(E1_PROJECT)
    expect(parsed.success).toBe(true)
  })

  it('rejects ids without the `p_` prefix and unknown fields (R6)', () => {
    expect(ProjectSchema.safeParse({ ...E1_PROJECT, id: 'proj_1' }).success).toBe(false)
    expect(ProjectSchema.safeParse({ ...E1_PROJECT, extra: 1 }).success).toBe(false)
  })

  it('rejects non-ISO timestamps', () => {
    expect(ProjectSchema.safeParse({ ...E1_PROJECT, createdAt: 'yesterday' }).success).toBe(false)
  })
})

describe('CreateProjectBodySchema', () => {
  it('accepts the E1 body `{directory}` and the optional name', () => {
    expect(CreateProjectBodySchema.safeParse({ directory: '/tmp/proj-a' }).success).toBe(true)
    expect(CreateProjectBodySchema.safeParse({ directory: '/tmp/proj-a', name: 'A' }).success).toBe(true)
  })

  it('rejects unknown fields and a missing directory', () => {
    expect(CreateProjectBodySchema.safeParse({ directory: '/tmp/a', extra: 1 }).success).toBe(false)
    expect(CreateProjectBodySchema.safeParse({ name: 'A' }).success).toBe(false)
  })
})

describe('UpdateProjectBodySchema', () => {
  it('accepts the E8 rename body and rejects `directory` (R6: directory 不接受修改)', () => {
    expect(UpdateProjectBodySchema.safeParse({ name: '重命名' }).success).toBe(true)
    expect(UpdateProjectBodySchema.safeParse({ directory: '/tmp/other' }).success).toBe(false)
    expect(UpdateProjectBodySchema.safeParse({}).success).toBe(false)
  })
})
