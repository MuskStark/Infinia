/*
 * Model-type filter tabs (specs/web R63, card C7): tests adapted from Cherry
 * Studio ProviderSettings/ModelList/__tests__/ModelTypeFilterTabs.test.tsx
 * (AGPL-3.0) against our five-kind row — every tab renders with its count,
 * switching fires onValueChange with the tab value, and hideEmptyFilters
 * drops zero-count tabs while keeping the active one visible.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { initI18n } from '../../../i18n/index.js'
import type { ModelListCapabilityCounts } from './derived.js'
import { ModelTypeFilterTabs } from './tabs.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const counts: ModelListCapabilityCounts = { all: 5, text: 3, image: 0, embedding: 1, audio: 0, rerank: 1 }

describe('ModelTypeFilterTabs (specs/web R63, card C7)', () => {
  it('renders 全部 plus one tab per kind with counts (E124)', () => {
    render(<ModelTypeFilterTabs value="all" onValueChange={() => {}} counts={counts} />)
    const tablist = screen.getByRole('tablist')
    expect(tablist.getAttribute('data-part')).toBe('model-filter-tabs')
    expect(screen.getByRole('tab', { name: '全部 5' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: '文本 3' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: '图像 0' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: '嵌入 1' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: '音频 0' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: '重排序 1' })).toBeTruthy()
  })

  it('switching a tab fires onValueChange and marks it selected (E124)', () => {
    const onValueChange = vi.fn()
    render(<ModelTypeFilterTabs value="all" onValueChange={onValueChange} counts={counts} />)
    const embedding = screen.getByRole('tab', { name: '嵌入 1' })
    // Radix TabsTrigger selects on mousedown, not click.
    fireEvent.mouseDown(embedding)
    expect(onValueChange).toHaveBeenCalledWith('embedding')
    expect(embedding.getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: '全部 5' }).getAttribute('aria-selected')).toBe('false')
  })

  it('hideEmptyFilters drops zero-count tabs but keeps the active one (E124)', () => {
    const { rerender } = render(
      <ModelTypeFilterTabs value="all" onValueChange={() => {}} counts={counts} hideEmptyFilters />,
    )
    expect(screen.queryByRole('tab', { name: '图像 0' })).toBeNull()
    expect(screen.queryByRole('tab', { name: '音频 0' })).toBeNull()
    expect(screen.getByRole('tab', { name: '文本 3' })).toBeTruthy()

    rerender(<ModelTypeFilterTabs value="image" onValueChange={() => {}} counts={counts} hideEmptyFilters />)
    expect(screen.getByRole('tab', { name: '图像 0' })).toBeTruthy()
  })
})
