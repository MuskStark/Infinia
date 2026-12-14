/*
 * StoreDetail acceptance (card R10.23, specs/web R132, E250): the detail
 * dialog's four sections, the two-step install (202 preview → confirm →
 * 201), the toast + action flip on success, the coded failure that keeps the
 * dialog open, and the pure-skill package's permission section.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { jsonResponse } from '../test/chatHarness.js'
import { initI18n } from '../i18n/index.js'
import { makeEntry, makeInstalled, renderStorePage, storeHandler } from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const SHA = 'a'.repeat(64)
const TS = '2026-12-01T08:00:00.000Z'

/** A with exec+network, two servers and one skill, six published versions. */
function entryA() {
  return makeEntry({
    id: 'app.infinia.a',
    name: '表格大师',
    latest: { version: '1.4.2', publishedAt: TS, changelog: '首个版本。', sha256: SHA, size: 1024, permissions: ['exec', 'network'], servers: 2, skills: 1 },
    versions: [
      { version: '1.4.2', publishedAt: TS, changelog: '首个版本。', sha256: SHA, size: 1024, yanked: false },
      { version: '1.3.0', publishedAt: TS, changelog: null, sha256: SHA, size: 1024, yanked: false },
      { version: '1.2.0', publishedAt: TS, changelog: '修正。', sha256: SHA, size: 1024, yanked: false },
      { version: '1.1.0', publishedAt: TS, changelog: null, sha256: SHA, size: 1024, yanked: false },
      { version: '1.0.0', publishedAt: TS, changelog: null, sha256: SHA, size: 1024, yanked: false },
      { version: '0.9.0', publishedAt: TS, changelog: null, sha256: SHA, size: 1024, yanked: false },
    ],
  })
}

interface World {
  catalog: ReturnType<typeof makeEntry>[]
  installed: ReturnType<typeof makeInstalled>[]
  updates: []
  failInstall: boolean
}

/** Renders the page with A in the catalog and an install route that records. */
async function openDialog(entry: ReturnType<typeof makeEntry>, world: World) {
  const harness = await renderStorePage({
    handler: storeHandler(
      { catalog: [entry], installed: world.installed, updates: world.updates },
      (request) => {
        if (request.method === 'POST' && request.url.pathname.endsWith('/install')) {
          const body = JSON.parse(request.bodyText ?? '{}') as { confirm?: boolean }
          if (body.confirm === true) {
            if (world.failInstall) {
              return jsonResponse(422, { error: { code: 'PACKAGE_INTEGRITY_FAILED', message: 'package sha256 mismatch' } })
            }
            world.installed.push(
              makeInstalled({
                packageId: entry.id,
                name: entry.name,
                version: entry.latest.version,
                servers: [{ id: 's1', name: 's1' }, { id: 's2', name: 's2' }],
                skills: ['skill-a'],
              }),
            )
            return jsonResponse(201, world.installed[world.installed.length - 1])
          }
          return jsonResponse(202, { entry, installed: null, permissions: entry.latest.permissions, entitled: true })
        }
        return undefined
      },
    ),
  })
  // Wait for the grid before clicking: the card appears after the catalog settles.
  await screen.findByText(entry.name, { selector: '[data-part="store-card-open"] span' })
  fireEvent.click(document.querySelector('[data-part="store-card-open"]')!)
  expect(await screen.findByRole('dialog')).toBeTruthy()
  return harness
}

describe('StoreDetail E250 — 详情对话框与两步安装', () => {
  it('shows the four sections, both permission rows and the store source line', async () => {
    const entry = entryA()
    const world: World = { catalog: [entry], installed: [], updates: [], failInstall: false }
    await openDialog(entry, world)

    const detail = document.querySelector('[data-part="store-detail"]')
    expect(detail).not.toBeNull()
    expect(detail!.getAttribute('role')).toBe('dialog')
    // Header: name, both type tags, the pinned meta line parts. The name
    // shows twice (sr-only dialog title + header) — assert on the header.
    const dialog = screen.getByRole('dialog')
    const header = document.querySelector('[data-part="store-detail-header"]')
    expect(header).not.toBeNull()
    expect(within(header as HTMLElement).getByText('表格大师')).toBeTruthy()
    expect(within(header as HTMLElement).getByText('MCP')).toBeTruthy()
    expect(within(header as HTMLElement).getByText('技能')).toBeTruthy()
    expect(dialog.textContent).toContain('Infinia 官方 · v1.4.2 · 6203 次下载 · 更新于')

    // The four section titles.
    for (const title of ['概览', '需要的权限', '包含', '版本']) {
      expect(within(dialog).getByRole('heading', { name: title })).toBeTruthy()
    }
    // Two permission rows, each with its 必需 tag.
    expect(within(dialog).getByText('运行本地程序')).toBeTruthy()
    expect(within(dialog).getByText('连接网络服务')).toBeTruthy()
    expect(within(dialog).getAllByText('必需')).toHaveLength(2)
    // The versions section caps at five rows.
    expect(dialog.textContent?.includes('0.9.0') ?? false).toBe(false)
    expect(dialog.textContent?.includes('1.0.0') ?? false).toBe(true)

    // Footer: the source line left, 关闭 right.
    expect(dialog.textContent).toContain('来自 Infinia 商店 · 已验证签名')
    expect(within(dialog).getByRole('button', { name: '关闭' })).toBeTruthy()
  })

  it('steps 202 preview → confirm panel → 201 installed, and never confirms early', async () => {
    const entry = entryA()
    const world: World = { catalog: [entry], installed: [], updates: [], failInstall: false }
    const harness = await openDialog(entry, world)
    const dialog = screen.getByRole('dialog')

    fireEvent.click(within(dialog).getByRole('button', { name: '安装' }))
    expect(await screen.findByText('安装前请确认')).toBeTruthy()
    const confirmDialog = screen.getByRole('dialog')
    expect(within(confirmDialog).getByText('将添加 2 个 MCP 服务器与 1 个技能。')).toBeTruthy()
    expect(within(confirmDialog).getByRole('button', { name: '取消' })).toBeTruthy()
    const confirmButton = within(confirmDialog).getByRole('button', { name: '确认安装' })

    // No request so far carried confirm:true.
    const installs = harness.requests.filter((request) => request.url.pathname.endsWith('/install'))
    expect(installs).toHaveLength(1)
    expect(JSON.parse(installs[0]!.bodyText ?? '{}').confirm).toBeUndefined()

    fireEvent.click(confirmButton)
    await waitFor(() => {
      expect(JSON.parse(harness.requests.filter((request) => request.url.pathname.endsWith('/install'))[1]!.bodyText ?? '{}').confirm).toBe(true)
    })
    // The dialog closes, the toast names the package, the card flips to 已安装.
    await waitFor(() => {
      expect(document.querySelector('[data-part="store-detail"]')).toBeNull()
    })
    expect(await screen.findByText('已安装 表格大师')).toBeTruthy()
    await waitFor(() => {
      const actions = document.querySelectorAll('[data-part="store-card-action"]')
      expect(actions).toHaveLength(1)
      expect(actions[0]!.textContent).toBe('已安装')
    })
    // The installed nav count climbed from 0 to 1.
    await waitFor(() => {
      expect(document.querySelector('[data-part="store-nav"][data-nav="installed"]')!.textContent).toContain('1')
    })
  })

  it('keeps the dialog open on 422 PACKAGE_INTEGRITY_FAILED with the coded line', async () => {
    const entry = entryA()
    const world: World = { catalog: [entry], installed: [], updates: [], failInstall: true }
    const harness = await openDialog(entry, world)
    const dialog = screen.getByRole('dialog')

    fireEvent.click(within(dialog).getByRole('button', { name: '安装' }))
    fireEvent.click(await within(screen.getByRole('dialog')).findByRole('button', { name: '确认安装' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('插件包完整性校验失败，已中止安装。')
    // The server's English developer message never reaches the page.
    expect(document.body.textContent).not.toContain('sha256 mismatch')
    // The dialog stays open.
    expect(document.querySelector('[data-part="store-detail"]')).not.toBeNull()
    const installs = harness.requests.filter((request) => request.url.pathname.endsWith('/install'))
    expect(installs).toHaveLength(2)
  })

  it('shows 这个插件不需要任何权限。 for a pure-skill package', async () => {
    const entry = makeEntry({
      id: 'app.infinia.skillonly',
      name: '纯技能',
      latest: { version: '1.0.0', publishedAt: TS, changelog: null, sha256: SHA, size: 8, permissions: [], servers: 0, skills: 2 },
    })
    const world: World = { catalog: [entry], installed: [], updates: [], failInstall: false }
    await openDialog(entry, world)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('这个插件不需要任何权限。')).toBeTruthy()
    expect(within(dialog).queryByText('MCP')).toBeNull()
    expect(within(dialog).getByText('技能')).toBeTruthy()
    // Only the kinds the package has are named — never "0 个 MCP 服务器".
    expect(within(dialog).getByText('包含 2 个技能。')).toBeTruthy()
    expect(dialog.textContent).not.toContain('0 个 MCP 服务器')
    fireEvent.click(within(dialog).getByRole('button', { name: '安装' }))
    expect(await within(screen.getByRole('dialog')).findByText('将添加 2 个技能。')).toBeTruthy()
  })

  it('names only the servers of a package without skills', async () => {
    const entry = makeEntry({
      id: 'app.infinia.serveronly',
      name: '纯服务器',
      latest: { version: '1.0.0', publishedAt: TS, changelog: null, sha256: SHA, size: 8, permissions: ['exec'], servers: 1, skills: 0 },
    })
    const world: World = { catalog: [entry], installed: [], updates: [], failInstall: false }
    await openDialog(entry, world)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('包含 1 个 MCP 服务器。')).toBeTruthy()
    expect(dialog.textContent).not.toContain('0 个技能')
    fireEvent.click(within(dialog).getByRole('button', { name: '安装' }))
    expect(await within(screen.getByRole('dialog')).findByText('将添加 1 个 MCP 服务器。')).toBeTruthy()
  })

  it('关闭 and 取消 both dismiss the dialog without installing', async () => {
    const entry = entryA()
    const world: World = { catalog: [entry], installed: [], updates: [], failInstall: false }
    const harness = await openDialog(entry, world)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }))
    await waitFor(() => {
      expect(document.querySelector('[data-part="store-detail"]')).toBeNull()
    })
    expect(harness.requests.filter((request) => request.url.pathname.endsWith('/install'))).toHaveLength(0)

    // Reopen and walk to the confirm panel; 取消 returns to the view (entry known).
    fireEvent.click(document.querySelector('[data-part="store-card-open"]')!)
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '安装' }))
    fireEvent.click(await within(screen.getByRole('dialog')).findByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' })).toBeTruthy()
    })
    expect(harness.requests.filter((request) => request.url.pathname.endsWith('/install'))).toHaveLength(1)
  })
})

describe('StoreDetail 付费预留 〔2026-12-13 补 · 付费预留〕 — specs/store R26/R27', () => {
  const paidEntry = (): ReturnType<typeof makeEntry> =>
    makeEntry({
      id: 'app.infinia.paid',
      name: '付费大师',
      access: { mode: 'paid' },
      latest: { version: '2.0.0', publishedAt: TS, changelog: null, sha256: SHA, size: 8, permissions: ['exec'], servers: 1, skills: 0 },
    })

  function paidHandler(entitled: boolean) {
    return (request: { method: string; url: { pathname: string } }) => {
      if (request.method === 'POST' && request.url.pathname.endsWith('/install')) {
        if (entitled) {
          return jsonResponse(202, { entry: paidEntry(), installed: null, permissions: ['exec'], entitled: true })
        }
        return jsonResponse(403, { error: { code: 'FORBIDDEN_ENTITLEMENT_REQUIRED', message: 'no entitlement' } })
      }
      return undefined
    }
  }

  it('an unentitled paid package shows the honest 付费 pill and the purchase notice, never an Install button', async () => {
    const entry = paidEntry()
    const world: World = { catalog: [entry], installed: [], updates: [], failInstall: false }
    await renderStorePage({
      handler: storeHandler({ catalog: [entry], installed: [], updates: [] }, paidHandler(false)),
    })
    await screen.findByText('付费大师')
    fireEvent.click(document.querySelector('[data-part="store-card-open"]')!)
    const dialog = await screen.findByRole('dialog')

    // The preview fires on open (the entitled probe), comes back refused.
    const paidPill = await within(dialog).findByText('付费', { selector: '[data-part="store-detail-paid"]' })
    expect(paidPill).toBeTruthy()
    expect(await within(dialog).findByText('这是一个付费插件。购买功能尚未开放，暂时无法安装；若你已获得授权，请重新打开安装。')).toBeTruthy()
    // No install/update button and no confirm panel.
    expect(within(dialog).queryByRole('button', { name: '安装' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: '确认安装' })).toBeNull()
  })

  it('an entitled paid package previews entitled and keeps the install flow', async () => {
    const entry = paidEntry()
    const world: World = { catalog: [entry], installed: [], updates: [], failInstall: false }
    await renderStorePage({
      handler: storeHandler({ catalog: [entry], installed: [], updates: [] }, paidHandler(true)),
    })
    await screen.findByText('付费大师')
    fireEvent.click(document.querySelector('[data-part="store-card-open"]')!)
    const dialog = await screen.findByRole('dialog')
    // Entitled: the normal install button (no paid pill, no notice).
    expect(await within(dialog).findByRole('button', { name: '安装' })).toBeTruthy()
    expect(within(dialog).queryByText('这是一个付费插件。购买功能尚未开放，暂时无法安装；若你已获得授权，请重新打开安装。')).toBeNull()
  })
})
