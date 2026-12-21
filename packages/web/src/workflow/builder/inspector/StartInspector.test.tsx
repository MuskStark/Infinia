/*
 * Card E3 acceptance: start settings add / delete / rename a field, flag
 * duplicate names, and edit choice options; each committed edit is exactly
 * one onApplyDoc.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, afterEach, describe, expect, it } from 'vitest'
import { useState, type ReactNode } from 'react'
import type { WorkflowGraphFieldDef, WorkflowGraphNode } from '@infinia/v2-protocol'

import type { StartInspectorProps } from '../contracts.js'
import { docOf, initInspectorI18n, InspectorWorld, stubResizeObserver } from './harness.js'
import StartInspector from './StartInspector.js'
import { sanitizeFieldId, retyped } from './startField.js'

beforeAll(async () => {
  stubResizeObserver()
  await initInspectorI18n()
})

afterEach(cleanup)

interface World {
  applied: Array<{ name: string; inputs: WorkflowGraphFieldDef[] }>
}

function renderStart(initialInputs: WorkflowGraphFieldDef[]): World {
  const world: World = { applied: [] }
  // The shell's contract: onApplyDoc installs the next document the panel
  // reads back — the harness replays it so successive edits compose.
  function Host(): ReactNode {
    const [doc, setDoc] = useState(docOf([{ id: 'start', type: 'start', inputs: initialInputs }]))
    const props: StartInspectorProps = {
      ctx: { api: null, catalog: [], validation: { valid: true, errors: [] }, runStates: new Map() },
      doc,
      onApplyDoc: (next) => {
        const node = next.graph.nodes.find((entry) => entry.type === 'start')
        world.applied.push({ name: next.name, inputs: node !== undefined && node.type === 'start' ? node.inputs : [] })
        setDoc(next)
      },
      onClose: () => {},
    }
    return <StartInspector {...props} />
  }
  const ui: ReactNode = (
    <InspectorWorld>
      <Host />
    </InspectorWorld>
  )
  render(ui)
  return world
}

const STRING_FIELD: WorkflowGraphFieldDef = { id: 'topic', type: 'string', label: '主题' }

function lastInputs(world: World): WorkflowGraphFieldDef[] {
  const last = world.applied[world.applied.length - 1]
  if (last === undefined) throw new Error('no apply happened')
  return last.inputs
}

describe('add / delete / rename', () => {
  it('Add input appends a fresh field id that does not collide', () => {
    const world = renderStart([{ id: 'field1', type: 'string', label: '' }])
    fireEvent.click(screen.getByTestId('start-field-add'))
    expect(lastInputs(world)).toHaveLength(2)
    expect(lastInputs(world)[1]?.id).toBe('field2')
  })

  it('the delete icon removes the field', () => {
    const world = renderStart([STRING_FIELD, { id: 'extra', type: 'number', label: '' }])
    fireEvent.click(screen.getAllByTestId('start-field-remove')[0] as HTMLElement)
    expect(lastInputs(world)).toHaveLength(1)
    expect(lastInputs(world)[0]?.id).toBe('extra')
  })

  it('renaming sanitizes on blur: spaces and casing become the field-id scheme', () => {
    const world = renderStart([STRING_FIELD])
    const nameInput = document.querySelector('[data-part="start-field-card"] input') as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: 'My Field!' } })
    fireEvent.blur(nameInput)
    expect(lastInputs(world)[0]?.id).toBe('my_field')
  })
})

describe('invalid states', () => {
  it('duplicate names are flagged inline', () => {
    renderStart([
      { id: 'same', type: 'string', label: '' },
      { id: 'same', type: 'number', label: '' },
    ])
    expect(screen.getAllByTestId('duplicate-name')).toHaveLength(2)
  })

  it('an empty name is flagged inline', () => {
    renderStart([{ id: '', type: 'string', label: '' }])
    expect(screen.getByText('名称不能为空。')).not.toBeNull()
  })
})

describe('per-type extras', () => {
  it('a choice field renders the options editor; adding an option writes the list', () => {
    const world = renderStart([{ id: 'level', type: 'choice', label: '', options: [{ value: 'high', label: '高' }] }])
    const editor = screen.getByTestId('start-field-options')
    expect(editor.querySelectorAll('input')).toHaveLength(2)
    fireEvent.click(screen.getByTestId('start-option-add'))
    expect(lastInputs(world)[0]?.options).toHaveLength(2)
  })

  it('a number field shows min and max', () => {
    renderStart([{ id: 'limit', type: 'number', label: '' }])
    expect(screen.getByLabelText('最小 输入字段 1')).not.toBeNull()
    expect(screen.getByLabelText('最大 输入字段 1')).not.toBeNull()
  })
})

describe('default value', () => {
  it('the enable switch writes a typed default; switching off removes it', () => {
    const world = renderStart([STRING_FIELD])
    fireEvent.click(screen.getByTestId('start-default-switch'))
    expect(lastInputs(world)[0]?.default).toBe('')
    fireEvent.change((document.querySelector('[data-part="start-field-default"] input') as HTMLInputElement), {
      target: { value: '周报' },
    })
    fireEvent.blur(document.querySelector('[data-part="start-field-default"] input') as HTMLInputElement)
    expect(lastInputs(world)[0]?.default).toBe('周报')
    fireEvent.click(screen.getByTestId('start-default-switch'))
    expect(lastInputs(world)[0]?.default).toBeUndefined()
  })
})

describe('reference chip', () => {
  it('the footer chip shows {{input.<name>}}', () => {
    renderStart([STRING_FIELD])
    const chip = screen.getByTestId('start-field-chip')
    expect(chip.textContent).toBe('{{input.topic}}')
  })
})

describe('sanitizeFieldId', () => {
  it('enforces [a-z][a-z0-9_]* and the 64-char cap', () => {
    expect(sanitizeFieldId('My Field!')).toBe('my_field')
    expect(sanitizeFieldId('9lives')).toBe('f9lives')
    expect(sanitizeFieldId('___')).toBe('field')
    expect(sanitizeFieldId('a'.repeat(80))).toBe('a'.repeat(64))
  })
})
