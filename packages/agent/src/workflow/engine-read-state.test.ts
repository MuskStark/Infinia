import { describe, expect, it } from 'vitest'

import { createEditFileTool } from '../tools/files/edit-file/index.js'
import { createReadFileTool } from '../tools/files/read-file/index.js'
import { makeRecord, newRig } from './engine-rig.js'

// Workflow steps obey the read-state guard (specs/workflow/SPEC.md R21/E20,
// 〔2026-12-04 补 · card C34〕): each run gets its own read-state map, every
// step's ToolContext carries it, and it is dropped when the run ends — so a
// step that edits a file no step of THIS run read fails FILE_NOT_READ, the
// read-then-edit order succeeds, and a second run starts from an empty map
// even on the same engine.

const ROOT = '/ws'

/** read-file a.ts → edit-file a.ts (the E20 positive graph). */
const READ_THEN_EDIT = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'read', type: 'tool', tool: 'read-file', params: { path: 'a.ts' } },
    {
      id: 'fix',
      type: 'tool',
      tool: 'edit-file',
      params: { path: 'a.ts', oldText: 'const a = 1;', newText: 'const a = 2;' },
    },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'fix' },
  ],
}

/** edit-file a.ts straight off the start node (no reader upstream). */
const EDIT_ONLY = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    {
      id: 'fix',
      type: 'tool',
      tool: 'edit-file',
      params: { path: 'a.ts', oldText: 'const a = 1;', newText: 'const a = 2;' },
    },
  ],
  edges: [{ from: 'start', to: 'fix' }],
}

function rigWithFileTools(): ReturnType<typeof newRig> {
  return newRig({ extraTools: [createReadFileTool(), createEditFileTool()] })
}

describe('workflow steps obey the read-state guard (R21/E20 〔2026-12-04 补〕)', () => {
  it('E20 正例: a step may edit a file an earlier step of the run read', async () => {
    const rig = rigWithFileTools()
    rig.fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    const record = await makeRecord(rig.runStore, READ_THEN_EDIT, { sandbox: 'workspace-write' })

    await rig.engine.execute(record)

    const fold = await rig.runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('fix')?.status).toBe('completed')
    await expect(rig.fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 2;\n' })
  })

  it('E20 错例: editing a file no step read fails the step with FILE_NOT_READ', async () => {
    const rig = rigWithFileTools()
    rig.fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    const record = await makeRecord(rig.runStore, EDIT_ONLY, { sandbox: 'workspace-write' })

    await rig.engine.execute(record)

    const fold = await rig.runStore.fold(record.id)
    expect(fold?.steps.get('fix')?.status).toBe('failed')
    // The FILE_NOT_READ refusal message, surfaced through the run error.
    expect((await rig.runStore.get(record.id))?.error?.message).toBe(
      'step fix: read the file with read-file before editing it: a.ts',
    )
    // The refused call left the file untouched.
    await expect(rig.fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 1;\n' })
  })

  it('E20 反例组: a second run starts from an empty map (run isolation)', async () => {
    const rig = rigWithFileTools()
    rig.fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    // Run 1 reads AND edits — its map ends with a fresh record for a.ts.
    const first = await makeRecord(rig.runStore, READ_THEN_EDIT, { sandbox: 'workspace-write' })
    await rig.engine.execute(first)
    await expect(rig.runStore.fold(first.id)).resolves.toMatchObject({ status: 'completed' })

    // Run 2 (same engine) only edits: the first run's read must not carry over.
    const second = await makeRecord(rig.runStore, EDIT_ONLY, { sandbox: 'workspace-write' })
    await rig.engine.execute(second)

    const fold = await rig.runStore.fold(second.id)
    expect(fold?.steps.get('fix')?.status).toBe('failed')
    expect((await rig.runStore.get(second.id))?.error?.message).toBe(
      'step fix: read the file with read-file before editing it: a.ts',
    )
  })
})
