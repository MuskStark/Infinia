/*
 * Model list group (specs/web R63/R64, card C7): tests adapted from Cherry
 * Studio ProviderSettings/ModelList/__tests__/ModelListGroup.test.tsx
 * (AGPL-3.0) against our group card — header (name + count + whole-group
 * switch), collapse toggling from the title row only, and the switch state
 * mirroring "every member enabled".
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../../../i18n/index.js'
import { UNGROUPED_MODEL_GROUP_KEY } from './derived.js'
import { ModelListGroup } from './group.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('ModelListGroup (specs/web R63/R64, card C7)', () => {
  it('renders the group name and member count in the header (R64)', () => {
    render(
      <ModelListGroup groupName="deepseek" count={2} open groupEnabled onToggleOpen={() => {}} onToggleEnabled={() => {}} />,
    )
    const header = screen.getByRole('button', { name: /deepseek/ })
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(header.getAttribute('data-part')).toBe('model-group-header')
    expect(header.textContent).toContain('2')
  })

  it('labels the fallback group 其他 (E123)', () => {
    render(
      <ModelListGroup
        groupName={UNGROUPED_MODEL_GROUP_KEY}
        count={2}
        open
        groupEnabled={false}
        onToggleOpen={() => {}}
        onToggleEnabled={() => {}}
      />,
    )
    expect(screen.getByRole('button', { name: /其他/ })).toBeTruthy()
  })

  it('toggling the header reports open state changes without touching the switch', () => {
    const onToggleOpen = vi.fn()
    render(
      <ModelListGroup groupName="deepseek" count={2} open groupEnabled onToggleOpen={onToggleOpen} onToggleEnabled={() => {}} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /deepseek/ }))
    expect(onToggleOpen).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('switch', { name: '整组启用' }).getAttribute('aria-checked')).toBe('true')
  })

  it('the group switch mirrors every-member-enabled and toggles the group (E126)', () => {
    const onToggleEnabled = vi.fn()
    render(
      <ModelListGroup groupName="deepseek" count={2} open groupEnabled={false} onToggleOpen={() => {}} onToggleEnabled={onToggleEnabled} />,
    )
    const groupSwitch = screen.getByRole('switch', { name: '整组启用' })
    expect(groupSwitch.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(groupSwitch)
    expect(onToggleEnabled).toHaveBeenCalledWith(true)
  })

  it('clicking the group switch does not toggle the group header', () => {
    const onToggleOpen = vi.fn()
    render(
      <ModelListGroup groupName="deepseek" count={2} open groupEnabled onToggleOpen={onToggleOpen} onToggleEnabled={() => {}} />,
    )
    const groupSwitch = screen.getByRole('switch', { name: '整组启用' })
    fireEvent.click(groupSwitch)
    fireEvent.keyDown(groupSwitch, { key: 'Enter' })
    expect(onToggleOpen).not.toHaveBeenCalled()
  })
})
