// Card W3 tests for the editor document (ui-workflow E19, E22, R20): one
// history step per public mutation, the 100-step cap, save/discard clearing
// history, and the dirty flag measured against the saved snapshot.
import { describe, expect, it } from 'vitest'

import { HISTORY_LIMIT, WorkflowEditor } from './document.js'
import type { EditorDocumentData } from './document.js'
import { addNode } from './operations.js'

function docWithNode(id: string, x = 0, y = 0): EditorDocumentData {
  return {
    name: 'Weekly report',
    graph: {
      nodes: [
        { id: 'start', type: 'start', inputs: [], position: { x, y } },
        { id, type: 'tool', tool: 'read-file', params: {}, position: { x: x + 10, y } },
      ],
      edges: [],
    },
  }
}

function baseDoc(): EditorDocumentData {
  return {
    name: 'Weekly report',
    description: 'Draft',
    graph: { nodes: [{ id: 'start', type: 'start', inputs: [] }], edges: [] },
  }
}

function addToolNode(editor: WorkflowEditor, requestedId: string): void {
  const result = addNode(editor.data, 'tool', { x: 100, y: 60 }, requestedId)
  editor.replace(result.doc)
}

describe('WorkflowEditor — one history step per public mutation (E19)', () => {
  it('undoes an added node away and redoes it back at the same position', () => {
    const editor = WorkflowEditor.create(baseDoc())
    expect(editor.canUndo).toBe(false)

    addToolNode(editor, 'fetch')
    expect(editor.data.graph.nodes.map((node) => node.id)).toEqual(['start', 'fetch'])

    editor.undo()
    expect(editor.data.graph.nodes.map((node) => node.id)).toEqual(['start'])

    editor.redo()
    const fetch = editor.data.graph.nodes.find((node) => node.id === 'fetch')
    expect(fetch?.position).toEqual({ x: 100, y: 60 })
    expect(fetch?.type).toBe('tool')
  })

  it('disables undo once the history is empty and redo once re-undone', () => {
    const editor = WorkflowEditor.create(baseDoc())
    addToolNode(editor, 'fetch')
    expect(editor.canUndo).toBe(true)
    expect(editor.canRedo).toBe(false)

    editor.undo()
    expect(editor.canUndo).toBe(false)
    expect(editor.canRedo).toBe(true)

    editor.undo()
    // The second undo is a no-op: still the base document.
    expect(editor.data.graph.nodes.length).toBe(1)
  })

  it('collapses two mutations into two undo steps, not one', () => {
    const editor = WorkflowEditor.create(baseDoc())
    addToolNode(editor, 'a')
    addToolNode(editor, 'b')

    editor.undo()
    expect(editor.data.graph.nodes.map((node) => node.id)).toEqual(['start', 'a'])
    editor.undo()
    expect(editor.data.graph.nodes.map((node) => node.id)).toEqual(['start'])
  })

  it('drops the oldest step beyond the 100-step cap (R20)', () => {
    const editor = WorkflowEditor.create(baseDoc())
    const limit = HISTORY_LIMIT
    for (let i = 0; i < limit + 1; i += 1) addToolNode(editor, `n${i}`)

    // Undo walks back through every retained step and then stops.
    for (let i = 0; i < limit; i += 1) editor.undo()
    expect(editor.canUndo).toBe(false)
    // The oldest retained state is the one right after the dropped base
    // state: n0 is present, the base-only state itself is unrecoverable.
    expect(editor.data.graph.nodes.map((node) => node.id)).toEqual(['start', 'n0'])
  })
})

describe('WorkflowEditor — dirty flag against the saved snapshot (E17/E22)', () => {
  it('starts clean and turns dirty on the first mutation', () => {
    const editor = WorkflowEditor.create(baseDoc())
    expect(editor.dirty).toBe(false)
    addToolNode(editor, 'fetch')
    expect(editor.dirty).toBe(true)
  })

  it('markSaved clears history and pins the snapshot (R20)', () => {
    const editor = WorkflowEditor.create(baseDoc())
    addToolNode(editor, 'fetch')
    editor.markSaved()

    expect(editor.dirty).toBe(false)
    expect(editor.canUndo).toBe(false)
    expect(editor.canRedo).toBe(false)

    addToolNode(editor, 'fetch-2')
    expect(editor.dirty).toBe(true)
    editor.undo()
    expect(editor.dirty).toBe(false)
    expect(editor.data.graph.nodes.map((node) => node.id)).toEqual(['start', 'fetch'])
  })

  it('reset restores the saved document and clears history (E22)', () => {
    const editor = WorkflowEditor.create(docWithNode('read'))
    addToolNode(editor, 'fetch')
    expect(editor.dirty).toBe(true)

    editor.reset()
    expect(editor.dirty).toBe(false)
    expect(editor.canUndo).toBe(false)
    expect(editor.canRedo).toBe(false)
    expect(editor.data).toEqual(docWithNode('read'))
  })

  it('replace commits a JSON-view submission as one undoable step (R20)', () => {
    const editor = WorkflowEditor.create(baseDoc())
    const submitted = docWithNode('read')
    editor.replace(submitted)

    expect(editor.dirty).toBe(true)
    expect(editor.data.name).toBe(submitted.name)
    editor.undo()
    expect(editor.data).toEqual(baseDoc())
  })

  it('keeps description editable through replace and undo', () => {
    const editor = WorkflowEditor.create(baseDoc())
    editor.replace({ ...baseDoc(), description: 'Updated blurb' })
    expect(editor.data.description).toBe('Updated blurb')
    editor.undo()
    expect(editor.data.description).toBe('Draft')
  })
})
