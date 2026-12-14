/*
 * R89 acceptance (card U8): the settings skills page — header anatomy
 * (title, scope tabs, gear, filter, search, add split button), the row
 * anatomy inside the bordered container (icon, name, source badge,
 * description, enable switch, overflow menu; 〔2026-12-13 修订 · R89〕the
 * try-now button and the import / discover / export actions are wired —
 * see `SkillsSettingsPage.actions.test.tsx`), scope and
 * enabled-only filtering, the optimistic toggle, the confirmed uninstall
 * (including the 409 built-in answer) and the detail view (back, metadata,
 * honest no-files body). Runs on the fake-fetch Api.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { renderSkills, skillsWorld } from './skillsTestSupport.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('SkillsSettingsPage list state (R89)', () => {
  it('renders the list state as exactly one content column (R128 ②, E246)', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('doc-md')
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the header anatomy and the bordered row container', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('doc-md')
    // R101: the page renders no in-page title — the scope tabs lead the row.
    expect(document.querySelector('[data-part="page-title"]')).toBeNull()
    expect(screen.queryByRole('heading', { name: '技能' })).toBeNull()
    expect(screen.getByRole('radiogroup', { name: '技能' })).not.toBeNull()
    expect(screen.getByRole('radio', { name: '全部' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radio', { name: '系统' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: '内置' })).toBeTruthy()
    expect((screen.getByRole('button', { name: '技能设置' }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: '筛选技能' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.getByRole('button', { name: '搜索技能' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '添加技能' })).toBeTruthy()

    const container = document.querySelector('[data-part="skill-list"]')
    expect(container).not.toBeNull()
    const rows = document.querySelectorAll('[data-part="skill-row"]')
    expect(rows).toHaveLength(3)
    const builtinRow = document.querySelector('[data-part="skill-row"][data-skill-id="doc-md"]')
    expect(builtinRow?.querySelector('[data-part="skill-source"]')?.textContent).toBe('内置')
    expect(builtinRow?.querySelector('[data-part="skill-icon"]')).not.toBeNull()
    expect(builtinRow?.querySelector('[data-part="skill-description"]')?.textContent).toBe(
      'Turn documents into markdown.',
    )
    const tryButton = builtinRow?.querySelector('[data-part="skill-try"]') as HTMLButtonElement
    expect(tryButton?.disabled).toBe(false)
    expect(tryButton?.textContent).toContain('立即试用')
    expect(builtinRow?.querySelector('[data-part="skill-toggle"]')?.getAttribute('data-enabled')).toBe('true')
  })

  it('filters rows by scope tabs: 内置 keeps builtin, 系统 keeps the local sources', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('doc-md')

    fireEvent.click(screen.getByRole('radio', { name: '内置' }))
    expect(screen.getByText('doc-md')).toBeTruthy()
    expect(screen.queryByText('my-skill')).toBeNull()
    expect(screen.queryByText('team-style')).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: '系统' }))
    expect(screen.queryByText('doc-md')).toBeNull()
    expect(screen.getByText('my-skill')).toBeTruthy()
    expect(screen.getByText('team-style')).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: '全部' }))
    expect(document.querySelectorAll('[data-part="skill-row"]')).toHaveLength(3)
  })

  it('filters with the 仅显示已开启技能 checkbox and the collapsible search', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('doc-md')

    fireEvent.keyDown(screen.getByRole('button', { name: '筛选技能' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: '仅显示已开启技能' }))
    expect(screen.queryByText('my-skill')).toBeNull()
    expect(document.querySelectorAll('[data-part="skill-row"]')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: '搜索技能' }))
    fireEvent.change(screen.getByRole('textbox', { name: '搜索技能' }), { target: { value: 'style' } })
    expect(screen.getByText('team-style')).toBeTruthy()
    expect(screen.queryByText('doc-md')).toBeNull()

    fireEvent.change(screen.getByRole('textbox', { name: '搜索技能' }), { target: { value: 'zzz' } })
    expect(screen.getByText('未找到匹配的资源')).toBeTruthy()
    expect(screen.getByText('尝试其他搜索关键词')).toBeTruthy()
  })

  it('toggles the enable switch optimistically and rolls back on failure', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('my-skill')
    fireEvent.click(screen.getByRole('switch', { name: '全局启用技能 my-skill' }))
    await waitFor(() => {
      const patch = world.requests.find((request) => request.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(patch?.url.pathname).toBe('/api/v1/skills/my-skill')
      expect(JSON.parse(patch?.bodyText ?? '{}')).toEqual({ enabled: true })
    })
    expect(
      document
        .querySelector('[data-part="skill-row"][data-skill-id="my-skill"]')
        ?.querySelector('[data-part="skill-toggle"]')
        ?.getAttribute('data-enabled'),
    ).toBe('true')

    world.failPatch()
    fireEvent.click(screen.getByRole('switch', { name: '全局启用技能 my-skill' }))
    // The failed PATCH rolls the optimistic flip back to the cached state.
    await waitFor(() => {
      expect(
        document
          .querySelector('[data-part="skill-row"][data-skill-id="my-skill"]')
          ?.querySelector('[data-part="skill-toggle"]')
          ?.getAttribute('data-enabled'),
      ).toBe('true')
    })
  })

  it('uninstalls through the confirmed dialog and keeps builtins protected', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('my-skill')

    // Uninstall the local skill: row menu → 卸载 → confirm dialog.
    fireEvent.keyDown(
      document.querySelector('[data-part="skill-row"][data-skill-id="my-skill"]')!.querySelector('[data-part="skill-menu"]')!,
      { key: 'Enter' },
    )
    fireEvent.click(await screen.findByRole('menuitem', { name: '卸载' }))
    const confirms = await screen.findAllByRole('button', { name: '卸载' })
    fireEvent.click(confirms[confirms.length - 1]!)
    await waitFor(() => {
      const removed = world.requests.find((request) => request.method === 'DELETE')
      expect(removed).toBeTruthy()
      expect(removed?.url.pathname).toBe('/api/v1/skills/my-skill')
    })
    await waitFor(() => {
      expect(screen.queryByText('my-skill')).toBeNull()
    })

    // The builtin answer keeps the skill and toasts the protection.
    fireEvent.keyDown(
      document.querySelector('[data-part="skill-row"][data-skill-id="doc-md"]')!.querySelector('[data-part="skill-menu"]')!,
      { key: 'Enter' },
    )
    fireEvent.click(await screen.findByRole('menuitem', { name: '卸载' }))
    const builtinConfirms = await screen.findAllByRole('button', { name: '卸载' })
    fireEvent.click(builtinConfirms[builtinConfirms.length - 1]!)
    await waitFor(() => {
      expect(screen.getByText('内置技能不可卸载')).toBeTruthy()
    })
    expect(screen.getByText('doc-md')).toBeTruthy()
  })

  it('opens the detail with metadata and honest no-files body, then goes back', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('doc-md')
    fireEvent.click(document.querySelector('[data-part="skill-row"][data-skill-id="doc-md"]')!)
    const detail = document.querySelector('[data-part="skill-detail"]')

    expect(document.querySelector('[data-part="skill-detail"][data-skill-id="doc-md"]')).not.toBeNull()
    expect(document.querySelector('[data-part="detail-name"]')?.textContent).toBe('doc-md')
    expect(screen.getByText('全局启用')).toBeTruthy()
    expect(screen.getByText('Turn documents into markdown.')).toBeTruthy()
    expect((screen.getAllByRole('button', { name: '立即试用' })[0] as HTMLButtonElement).disabled).toBe(false)
    // The file browser region renders the honest empty state.
    expect(screen.getByText('未找到文件')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(document.querySelector('[data-part="skill-row"][data-skill-id="doc-md"]')).not.toBeNull()

    // Back inside, the ⋯ menu offers the wired folder / export actions
    // (no per-skill update check: packages update through the store) and the
    // uninstall.
    fireEvent.click(document.querySelector('[data-part="skill-row"][data-skill-id="doc-md"]')!)
    fireEvent.keyDown(
      document.querySelector('[data-part="skill-detail"]')!.querySelector('[data-part="skill-menu"]')!,
      { key: 'Enter' },
    )
    expect((await screen.findByRole('menuitem', { name: '打开文件夹' })).getAttribute('data-disabled')).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '检查更新' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: '供外部智能体使用' }).getAttribute('data-disabled')).toBeNull()
    expect(screen.getByRole('menuitem', { name: '卸载' }).getAttribute('data-disabled')).toBeNull()
  })

  it('toggles the global enable switch inside the detail', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('my-skill')
    fireEvent.click(document.querySelector('[data-part="skill-row"][data-skill-id="my-skill"]')!)
    await screen.findByText('A local authoring skill.')
    fireEvent.click(screen.getByRole('switch', { name: '全局启用技能 my-skill' }))
    await waitFor(() => {
      const patch = world.requests.find((request) => request.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(JSON.parse(patch?.bodyText ?? '{}')).toEqual({ enabled: true })
    })
  })

  it('renders the detail state as exactly one content column (R128 ②, E246)', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('my-skill')
    fireEvent.click(document.querySelector('[data-part="skill-row"][data-skill-id="my-skill"]')!)
    await screen.findByText('A local authoring skill.')
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })
})
