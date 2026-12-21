/*
 * Card E3 acceptance: the settings drawer's name and description edits go
 * through onApplyDoc, Save is disabled when clean and enabled when dirty,
 * and Delete workflow confirms with a dialog naming the workflow.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, afterEach, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import type { Workflow } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../../canvas/document.js'
import type { SettingsDrawerProps } from '../contracts.js'
import { docOf, initInspectorI18n, InspectorWorld, stubResizeObserver } from './harness.js'
import SettingsDrawer from './SettingsDrawer.js'

beforeAll(async () => {
  stubResizeObserver()
  await initInspectorI18n()
})

afterEach(cleanup)

interface World {
  applied: EditorDocumentData[]
  saved: number
  deleted: number
  json: number
}

const DOC: EditorDocumentData = docOf([
  { id: 'start', type: 'start', inputs: [] },
  { id: 'g', type: 'llm', prompt: '' },
])

const WORKFLOW: Workflow = {
  id: 'w_1',
  name: '周报',
  createdAt: '2026-12-15T08:00:00.000Z',
  updatedAt: '2026-12-15T09:30:00.000Z',
  graph: DOC.graph,
}

function renderDrawer(overrides: Partial<SettingsDrawerProps> = {}): World {
  const world: World = { applied: [], saved: 0, deleted: 0, json: 0 }
  const props: SettingsDrawerProps = {
    workflow: WORKFLOW,
    doc: DOC,
    dirty: false,
    saving: false,
    onApplyDoc: (next) => {
      world.applied.push(next)
    },
    onSave: () => {
      world.saved += 1
    },
    onDeleteWorkflow: () => {
      world.deleted += 1
    },
    onEditJson: () => {
      world.json += 1
    },
    onClose: () => {},
    ...overrides,
  }
  const ui: ReactNode = (
    <InspectorWorld>
      <SettingsDrawer {...props} />
    </InspectorWorld>
  )
  render(ui)
  return world
}

function nameInput(): HTMLInputElement {
  return document.querySelector('[data-part="settings-drawer"] input') as HTMLInputElement
}

describe('name and description', () => {
  it('a committed name edit calls onApplyDoc with the new name', () => {
    const world = renderDrawer()
    fireEvent.change(nameInput(), { target: { value: '巡检' } })
    fireEvent.blur(nameInput())
    expect(world.applied[0]?.name).toBe('巡检')
    expect(world.applied[0]?.graph).toBe(DOC.graph)
  })

  it('a committed description edit writes it; empty drops the key', () => {
    const world = renderDrawer()
    const description = screen.getByLabelText('说明') as HTMLTextAreaElement
    fireEvent.change(description, { target: { value: '每周五出报告。' } })
    fireEvent.blur(description)
    expect(world.applied[0]?.description).toBe('每周五出报告。')
    fireEvent.change(description, { target: { value: '' } })
    fireEvent.blur(description)
    expect(world.applied[1]?.description).toBeUndefined()
  })
})

describe('meta row and save', () => {
  it('shows the node count and the saved time', () => {
    renderDrawer()
    expect(screen.getByTestId('settings-meta').textContent).toContain('2 个节点')
    expect(screen.getByTestId('settings-meta').textContent).toContain('保存于')
  })

  it('Save is disabled when clean and never fires', () => {
    const world = renderDrawer()
    const save = screen.getByTestId('save-workflow') as HTMLButtonElement
    expect(save.disabled).toBe(true)
    expect(save.textContent).toBe('保存工作流')
    fireEvent.click(save)
    expect(world.saved).toBe(0)
  })

  it('Save is enabled when dirty and fires; the saving state relabels and disables', () => {
    const world = renderDrawer({ dirty: true })
    const save = screen.getByTestId('save-workflow') as HTMLButtonElement
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    expect(world.saved).toBe(1)
    cleanup()
    renderDrawer({ dirty: true, saving: true })
    const saving = screen.getByTestId('save-workflow') as HTMLButtonElement
    expect(saving.disabled).toBe(true)
    expect(saving.textContent).toBe('保存中…')
  })
})

describe('advanced and danger zone', () => {
  it('Edit the graph as JSON calls onEditJson', () => {
    const world = renderDrawer()
    fireEvent.click(screen.getByTestId('edit-json'))
    expect(world.json).toBe(1)
  })

  it('Delete workflow confirms naming the workflow before calling back', async () => {
    const world = renderDrawer()
    fireEvent.click(screen.getByTestId('delete-workflow'))
    expect(await screen.findByText('删除工作流？')).not.toBeNull()
    expect(screen.getByText('将永久删除「周报」。')).not.toBeNull()
    // Cancel keeps the workflow.
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(screen.queryByText('删除工作流？')).toBeNull()
    })
    expect(world.deleted).toBe(0)
    // Confirm goes through.
    fireEvent.click(screen.getByTestId('delete-workflow'))
    await screen.findByText('删除工作流？')
    const confirms = screen.getAllByRole('button', { name: '删除' })
    fireEvent.click(confirms[confirms.length - 1] as HTMLElement)
    await waitFor(() => {
      expect(world.deleted).toBe(1)
    })
  })
})
