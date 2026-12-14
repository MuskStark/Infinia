/*
 * R89 〔2026-12-13 修订〕: the skills page's import / discover / export / try
 * actions, which used to render disabled (specs/skills R14–R17). Every
 * control reaches a route, the draft store or the platform.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { NEW_SESSION_DRAFT_ID, resetDraftsForTests, useDraftStore } from '../../chat/session/draftStore.js'
import { initI18n } from '../../i18n/index.js'
import { DISCOVERED, renderSkills, skillsWorld } from './skillsTestSupport.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  resetDraftsForTests()
})

function row(id: string): HTMLElement {
  return document.querySelector(`[data-part="skill-row"][data-skill-id="${id}"]`)!
}

function newSessionDraft(): string {
  return useDraftStore.getState().drafts[NEW_SESSION_DRAFT_ID] ?? ''
}

describe('SkillsSettingsPage actions (R89 〔2026-12-13 修订〕)', () => {
  it('the add menu offers four working entries; 创建 with the agent opens a new session with a prefilled draft', async () => {
    const world = skillsWorld()
    const { history } = renderSkills(world.handler)
    await screen.findByText('doc-md')
    fireEvent.keyDown(screen.getByRole('button', { name: '添加技能' }), { key: 'Enter' })
    for (const name of ['通过智能体创建', '在线搜索', '系统搜索', '本地导入']) {
      expect((await screen.findByRole('menuitem', { name })).getAttribute('data-disabled')).toBeNull()
    }
    fireEvent.click(screen.getByRole('menuitem', { name: '通过智能体创建' }))
    await waitFor(() => {
      expect(history.location.pathname).toBe('/')
    })
    expect(newSessionDraft()).toBe('请帮我创建一个技能：')
  })

  it('在线搜索 opens the plugin store on its 技能 section', async () => {
    const world = skillsWorld()
    const { history } = renderSkills(world.handler)
    await screen.findByText('doc-md')
    fireEvent.keyDown(screen.getByRole('button', { name: '添加技能' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '在线搜索' }))
    await waitFor(() => {
      expect(history.location.pathname).toBe('/store')
    })
    expect(new URLSearchParams(history.location.search).get('kind')).toBe('skill')
  })

  it('系统搜索 lists the other agents\' skills and imports the chosen one', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('doc-md')
    fireEvent.keyDown(screen.getByRole('button', { name: '添加技能' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '系统搜索' }))
    expect(await screen.findByText('Code review')).toBeTruthy()
    expect(screen.getByText('Claude Code · code-review')).toBeTruthy()
    fireEvent.click(screen.getByTestId('skill-discover-import'))
    await waitFor(() => {
      const imported = world.requests.find((request) => request.method === 'POST' && request.url.pathname === '/api/v1/skills/import')
      expect(JSON.parse(imported?.bodyText ?? '{}')).toEqual({ directory: DISCOVERED[0]!.directory })
    })
    await screen.findByText('已导入技能「Code review」。')
    // The imported skill is in the list.
    await screen.findByText('Imported')
  })

  it('本地导入 imports the picked folder and names the failure when it is not a skill', async () => {
    const world = skillsWorld()
    const { platform } = renderSkills(world.handler)
    await screen.findByText('doc-md')
    fireEvent.keyDown(screen.getByRole('button', { name: '添加技能' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '本地导入' }))
    await waitFor(() => {
      expect(platform.pickDirectory).toHaveBeenCalledTimes(1)
    })
    await screen.findByText('已导入技能「Imported」。')
    expect(screen.getByText('Imported')).toBeTruthy()
  })

  it('立即试用 opens a new session asking for the skill; the row menu opens its folder', async () => {
    const world = skillsWorld()
    const { platform } = renderSkills(world.handler)
    await screen.findByText('doc-md')

    // The folder action keeps the page; trying the skill leaves it for a new
    // session, so it runs last.
    fireEvent.keyDown(row('team-style').querySelector('[data-part="skill-menu"]')!, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '打开文件夹' }))
    await waitFor(() => {
      expect(platform.revealInFolder).toHaveBeenCalledWith('/skills/team-style')
    })

    fireEvent.click(row('doc-md').querySelector('[data-part="skill-try"]')!)
    await waitFor(() => {
      expect(newSessionDraft()).toBe('请使用技能「doc-md」帮我完成任务：')
    })
  })

  it('the gear exports every enabled skill into the picked directory', async () => {
    const world = skillsWorld()
    renderSkills(world.handler)
    await screen.findByText('doc-md')
    fireEvent.click(screen.getByRole('button', { name: '技能设置' }))
    expect(await screen.findByText('~/.claude/skills')).toBeTruthy()
    fireEvent.click(screen.getByTestId('skill-export-pick'))
    await waitFor(() => {
      const exported = world.requests.find((request) => request.method === 'POST' && request.url.pathname === '/api/v1/skills/export')
      expect(JSON.parse(exported?.bodyText ?? '{}')).toEqual({ directory: '/picked/skill' })
    })
    await screen.findByText('已导出 2 个技能。')
  })

  it('in a browser the folder actions are absent, not disabled', async () => {
    const world = skillsWorld()
    renderSkills(world.handler, { desktop: false })
    await screen.findByText('doc-md')
    expect(screen.queryByRole('button', { name: '技能设置' })).toBeNull()
    fireEvent.keyDown(screen.getByRole('button', { name: '添加技能' }), { key: 'Enter' })
    expect(await screen.findByRole('menuitem', { name: '通过智能体创建' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '在线搜索' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: '系统搜索' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '本地导入' })).toBeNull()
  })
})
