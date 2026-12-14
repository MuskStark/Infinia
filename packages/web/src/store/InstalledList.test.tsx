/*
 * InstalledList acceptance (card R10.23, specs/web R133, E251): the two-row
 * installed view with source tags and the update-only-for-store rule, the
 * two-step uninstall confirm, the empty state's way back to the catalog, and
 * the local .ipk install flow through the platform path picker.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { UpdateCheck } from '@infinia/v2-protocol'
import type { FakePlatform } from '../test/fakePlatform.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { jsonResponse, noContentResponse } from '../test/chatHarness.js'
import { initI18n } from '../i18n/index.js'
import { makeEntry, makeInstalled, makeInspection, makeUpdate, renderStorePage, storeHandler } from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const SHA = 'a'.repeat(64)
const TS = '2026-12-01T08:00:00.000Z'

interface World {
  catalog: ReturnType<typeof makeEntry>[]
  installed: ReturnType<typeof makeInstalled>[]
  updates: UpdateCheck[]
}

/** B: store-installed with one server + two skills and a newer catalog version. */
function makeWorld(): World {
  const catalog = [makeEntry({ id: 'app.infinia.b', name: '写作助手', latest: { version: '1.1.0', publishedAt: TS, changelog: null, sha256: SHA, size: 8, permissions: [], servers: 1, skills: 0 } })]
  const installed = [
    makeInstalled({
      packageId: 'app.infinia.b',
      name: '写作助手',
      version: '1.0.0',
      servers: [{ id: 'srv-main', name: 'srv-main' }],
      skills: ['skill-a', 'skill-b'],
    }),
    makeInstalled({ packageId: 'app.infinia.local', name: '本地技能包', source: 'local', version: '0.3.0', skills: ['skill-l'] }),
  ]
  return {
    catalog,
    installed,
    updates: [makeUpdate({ packageId: 'app.infinia.b', name: '写作助手', installedVersion: '1.0.0', latestVersion: '1.1.0' })],
  }
}

async function openInstalledView(world: World, platform?: FakePlatform) {
  const handler = storeHandler(world, (request) => {
    const { method } = request
    const { pathname } = request.url
    if (method === 'DELETE' && pathname === '/api/v1/store/packages/app.infinia.b') {
      world.installed = world.installed.filter((record) => record.packageId !== 'app.infinia.b')
      return noContentResponse()
    }
    if (method === 'POST' && pathname === '/api/v1/store/local') {
      const body = JSON.parse(request.bodyText ?? '{}') as { confirm?: boolean; path?: string }
      if (body.confirm === true) {
        const record = makeInstalled({ packageId: 'app.infinia.localpkg', name: '本地技能包', source: 'local', version: '0.9.0', skills: ['skill-x'] })
        world.installed.push(record)
        return jsonResponse(201, record)
      }
      return jsonResponse(202, makeInspection({ id: 'app.infinia.localpkg', name: '本地技能包', permissions: ['exec'] }))
    }
    return undefined
  })
  const harness = await renderStorePage(platform === undefined ? { handler } : { handler, platform })
  // Open the installed view via the nav (the button carries the count span);
  // the router mounts the route asynchronously, so wait for the page first.
  await screen.findByRole('heading', { name: '插件' })
  fireEvent.click(document.querySelector('[data-part="store-nav"][data-nav="installed"]')!)
  return harness
}

describe('InstalledList E251 — 已安装视图与本地包', () => {
  it('renders two rows with the pinned meta, source tags and update-only-for-store', async () => {
    const world = makeWorld()
    await openInstalledView(world)

    const list = await screen.findByText('写作助手')
    expect(list).toBeTruthy()
    const rows = document.querySelectorAll('[data-part="installed-row"]')
    expect(rows).toHaveLength(2)

    const bRow = document.querySelector('[data-part="installed-row"][data-package-id="app.infinia.b"]')!
    expect(bRow.textContent).toContain('v1.0.0 · 1 个服务器 · 2 个技能')
    expect(within(bRow as HTMLElement).getByText('商店')).toBeTruthy()
    expect(within(bRow as HTMLElement).getByRole('button', { name: '更新' })).toBeTruthy()
    expect(within(bRow as HTMLElement).getByRole('button', { name: '卸载' })).toBeTruthy()

    const lRow = document.querySelector('[data-part="installed-row"][data-package-id="app.infinia.local"]')!
    expect(within(lRow as HTMLElement).getByText('本地')).toBeTruthy()
    expect(within(lRow as HTMLElement).queryByRole('button', { name: '更新' })).toBeNull()
    expect(within(lRow as HTMLElement).getByRole('button', { name: '卸载' })).toBeTruthy()
  })

  it('a store package shows its catalog emoji; a local one keeps the puzzle icon', async () => {
    const world = makeWorld()
    world.catalog = [{ ...world.catalog[0]!, iconEmoji: '✍️' }]
    await openInstalledView(world)

    await screen.findByText('写作助手')
    const bRow = document.querySelector('[data-part="installed-row"][data-package-id="app.infinia.b"]')!
    expect(bRow.querySelector('[data-part="installed-icon"]')?.textContent).toBe('✍️')
    const lRow = document.querySelector('[data-part="installed-row"][data-package-id="app.infinia.local"]')!
    expect(lRow.querySelector('[data-part="installed-icon"]')?.textContent).toBe('🧩')
  })

  it('uninstall asks first: 取消 does nothing, 卸载 DELETEs and toasts', async () => {
    const world = makeWorld()
    const harness = await openInstalledView(world)
    const bRow = document.querySelector('[data-part="installed-row"][data-package-id="app.infinia.b"]')!
    fireEvent.click(within(bRow as HTMLElement).getByRole('button', { name: '卸载' }))

    // The confirm dialog names the package before anything is deleted.
    expect(await screen.findByText('卸载 写作助手？')).toBeTruthy()
    expect(screen.getByText('会一并移除它添加的 MCP 服务器与技能。')).toBeTruthy()
    const deletes = () => harness.requests.filter((request) => request.method === 'DELETE')
    expect(deletes()).toHaveLength(0)

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(deletes()).toHaveLength(0)
    expect(document.querySelector('[data-part="installed-row"][data-package-id="app.infinia.b"]')).not.toBeNull()

    fireEvent.click(within(document.querySelector('[data-part="installed-row"][data-package-id="app.infinia.b"]') as HTMLElement).getByRole('button', { name: '卸载' }))
    fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: '卸载' }))
    await waitFor(() => {
      expect(deletes().some((request) => request.url.pathname === '/api/v1/store/packages/app.infinia.b')).toBe(true)
    })
    await waitFor(() => {
      expect(document.querySelector('[data-part="installed-row"][data-package-id="app.infinia.b"]')).toBeNull()
    })
    expect(await screen.findByText('已卸载 写作助手')).toBeTruthy()
  })

  it('shows the empty state and 浏览商店 returns to the catalog', async () => {
    const world = makeWorld()
    world.installed = []
    await openInstalledView(world)
    expect(await screen.findByText('还没有安装插件')).toBeTruthy()
    expect(screen.getByText('到商店里逛逛，把 MCP 服务器与技能装进来。')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '浏览商店' }))
    await waitFor(() => {
      expect(document.querySelector('[data-part="store-search"]')).not.toBeNull()
      expect(document.querySelector('[data-part="installed-list"]')).toBeNull()
    })
    expect(document.querySelector('[data-part="store-nav"][data-nav="all"]')!.getAttribute('aria-pressed')).toBe('true')
  })

  it('从文件安装… picks a path, POSTs /store/local {path} and opens the local confirm', async () => {
    const world = makeWorld()
    const platform = createFakePlatform()
    vi.mocked(platform.pickFilePath).mockResolvedValue('/tmp/x/a.ipk')
    const harness = await openInstalledView(world, platform)
    // The local-install entry lives on the catalog view, not the installed list.
    fireEvent.click(document.querySelector('[data-part="store-nav"][data-nav="all"]')!)
    await screen.findByText('写作助手')

    fireEvent.click(screen.getByRole('button', { name: '从文件安装…' }))
    expect(platform.pickFilePath).toHaveBeenCalledWith({ accept: ['.ipk'] })

    const locals = () => harness.requests.filter((request) => request.url.pathname === '/api/v1/store/local')
    await waitFor(() => {
      expect(locals()).toHaveLength(1)
    })
    expect(JSON.parse(locals()[0]!.bodyText ?? '{}')).toEqual({ path: '/tmp/x/a.ipk' })

    // 202 → the confirm panel with the local warning (the loading title also
    // reads 安装前请确认, so wait for the warning — only the panel has it).
    expect(await screen.findByText('这是一个未经商店验证的本地包，请确认你信任它的来源。')).toBeTruthy()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('安装前请确认')).toBeTruthy()
    expect(locals().every((request) => JSON.parse(request.bodyText ?? '{}').confirm !== true)).toBe(true)
    expect(within(dialog).getByRole('button', { name: '确认安装' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '取消' })).toBeTruthy()
  })

  it('does not POST anything when pickFilePath resolves null', async () => {
    const world = makeWorld()
    const platform = createFakePlatform()
    vi.mocked(platform.pickFilePath).mockResolvedValue(null)
    const harness = await openInstalledView(world, platform)
    fireEvent.click(document.querySelector('[data-part="store-nav"][data-nav="all"]')!)
    await screen.findByText('写作助手')

    fireEvent.click(screen.getByRole('button', { name: '从文件安装…' }))
    expect(platform.pickFilePath).toHaveBeenCalledTimes(1)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(harness.requests.filter((request) => request.url.pathname === '/api/v1/store/local')).toHaveLength(0)
  })
})
