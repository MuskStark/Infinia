import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PackageVersion, PublisherPackage } from '@infinia/v2-protocol'

import { DEFAULT_SITE_CONFIG } from '../../lib/site.js'
import { DeveloperCard } from './DeveloperCard.js'
import { DEMO_PACKAGE, PUBLISHER_ACCOUNT, errorResponse, jsonResponse, stubFetch, withSite } from './test-utils.js'

/*
 * The publish controls of the developer card (specs/website R21 as revised
 * on 2026-12-12, E16 second half): listing, unlisting, and yanking versions
 * — with the one-step confirm before a yank, the disabled publish of an
 * empty draft, the suspended note, and the error notice on failures.
 */

function versionOf(value: string, yanked = false): PackageVersion {
  return {
    version: value,
    changelog: value === '1.0.1' ? 'First' : null,
    sha256: 'ab'.repeat(32),
    size: 3,
    permissions: [],
    yanked,
    createdAt: '2026-12-01T00:00:00.000Z',
  }
}

const DRAFT: PublisherPackage = { ...DEMO_PACKAGE, versions: [versionOf('1.0.1'), versionOf('1.0.0')] }
const PUBLISHED: PublisherPackage = { ...DRAFT, status: 'published' }
const SUSPENDED: PublisherPackage = { ...DRAFT, status: 'suspended' }

/** Mounts the developer card with `items` as the package list; records every POST URL. */
function mountWith(items: PublisherPackage[], onPost?: (url: string) => Response): string[] {
  const posts: string[] = []
  stubFetch((url, init) => {
    if (url === '/api/v1/store/publisher/packages' && (init?.method ?? 'GET') === 'GET') {
      return jsonResponse({ items, nextCursor: null })
    }
    if (init?.method === 'POST') {
      posts.push(url)
      return onPost === undefined ? errorResponse('INTERNAL_ERROR', 500) : onPost(url)
    }
    throw new Error(`unexpected ${url}`)
  })
  withSite(<DeveloperCard />, { bootstrap: { config: DEFAULT_SITE_CONFIG, account: PUBLISHER_ACCOUNT } })
  return posts
}

/** The version-list row of `text` — the `<span>` in the panel, not the table's latest-version cell. */
function versionRow(text: string): HTMLElement {
  const label = screen.getByText(text, { selector: 'span' })
  const row = label.closest('div')
  if (row === null) throw new Error(`no row element around ${text}`)
  return row
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('E16 上架、下架与撤回', () => {
  it('点「上架」发出 publish，标签变「在架」，按钮变「下架」', async () => {
    const posts = mountWith([DRAFT], () => jsonResponse({ ...DRAFT, status: 'published' }))
    fireEvent.click(await screen.findByRole('button', { name: '上架' }))
    await waitFor(() => expect(posts).toEqual(['/api/v1/store/publisher/packages/app.infinia.demo/publish']))
    expect(await screen.findByText('在架')).toBeTruthy()
    expect(screen.getByRole('button', { name: '下架' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '上架' })).toBeNull()
    expect(screen.queryByText('草稿')).toBeNull()
  })

  it('点「下架」发出 unpublish，回到「草稿」', async () => {
    const posts = mountWith([PUBLISHED], () => jsonResponse({ ...DRAFT, status: 'draft' }))
    fireEvent.click(await screen.findByRole('button', { name: '下架' }))
    await waitFor(() => expect(posts).toEqual(['/api/v1/store/publisher/packages/app.infinia.demo/unpublish']))
    expect(await screen.findByText('草稿')).toBeTruthy()
    expect(screen.getByRole('button', { name: '上架' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '下架' })).toBeNull()
  })

  it('「撤回」先出确认；取消不发请求；确认后发 yank，带「已撤回」与「恢复」', async () => {
    const posts = mountWith([DRAFT], () => jsonResponse({ ...DRAFT, versions: [versionOf('1.0.1', true), versionOf('1.0.0')] }))
    fireEvent.click(await screen.findByRole('button', { name: '版本' }))
    fireEvent.click(within(versionRow('1.0.1')).getByRole('button', { name: '撤回' }))
    expect(screen.getByText('撤回 v1.0.1？已安装的用户不受影响，但新用户将装不到这个版本。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy()
    expect(posts).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('撤回 v1.0.1？已安装的用户不受影响，但新用户将装不到这个版本。')).toBeNull()
    expect(posts).toHaveLength(0)
    fireEvent.click(within(versionRow('1.0.1')).getByRole('button', { name: '撤回' }))
    fireEvent.click(screen.getByRole('button', { name: '撤回' }))
    await waitFor(() => expect(posts).toEqual(['/api/v1/store/publisher/packages/app.infinia.demo/versions/1.0.1/yank']))
    expect(await screen.findByText('已撤回')).toBeTruthy()
    expect(screen.getByRole('button', { name: '恢复' })).toBeTruthy()
    expect(within(versionRow('1.0.1')).queryByRole('button', { name: '撤回' })).toBeNull()
  })

  it('已撤回版本点「恢复」发 unyank，标签消失', async () => {
    const posts = mountWith([{ ...DRAFT, versions: [versionOf('1.0.1', true), versionOf('1.0.0')] }], () => jsonResponse(DRAFT))
    fireEvent.click(await screen.findByRole('button', { name: '版本' }))
    fireEvent.click(await screen.findByRole('button', { name: '恢复' }))
    await waitFor(() => expect(posts).toEqual(['/api/v1/store/publisher/packages/app.infinia.demo/versions/1.0.1/unyank']))
    expect(await screen.findByText('1.0.1', { selector: 'span' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '撤回' }).length).toBe(2)
    expect(screen.queryByRole('button', { name: '恢复' })).toBeNull()
    expect(screen.queryByText('已撤回')).toBeNull()
  })

  it('无版本的草稿：「上架」禁用、行下有说明，点击不发请求', async () => {
    const posts = mountWith([{ ...DEMO_PACKAGE, versions: [] }])
    const publish = (await screen.findByRole('button', { name: '上架' })) as HTMLButtonElement
    expect(publish.disabled).toBe(true)
    expect(screen.getByText('先上传一个版本。')).toBeTruthy()
    fireEvent.click(publish)
    expect(posts).toHaveLength(0)
  })

  it('只有已撤回版本的草稿：「上架」一开始就禁用并说明（与云端判空的规则一致）', async () => {
    const posts = mountWith([{ ...DRAFT, versions: [versionOf('1.0.1', true), versionOf('1.0.0', true)] }])
    const publish = (await screen.findByRole('button', { name: '上架' })) as HTMLButtonElement
    expect(publish.disabled).toBe(true)
    expect(screen.getByText('先上传一个版本。')).toBeTruthy()
    fireEvent.click(publish)
    expect(posts).toHaveLength(0)
  })

  it('已停用的包没有上架/下架按钮，行下有说明', async () => {
    mountWith([SUSPENDED])
    await screen.findByRole('button', { name: '版本' })
    expect(screen.queryByRole('button', { name: '上架' })).toBeNull()
    expect(screen.queryByRole('button', { name: '下架' })).toBeNull()
    expect(screen.getByText('已被停用，请联系站点管理员。')).toBeTruthy()
  })

  it('接口 500：卡顶提示条、行不变', async () => {
    const posts = mountWith([DRAFT])
    fireEvent.click(await screen.findByRole('button', { name: '上架' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(await screen.findByRole('alert').then((alert) => alert.textContent)).toBe('出了点问题，请稍后再试。')
    expect(screen.getByText('草稿')).toBeTruthy()
    expect(screen.getByRole('button', { name: '上架' })).toBeTruthy()
    expect(screen.queryByText('先上传一个版本。')).toBeNull()
  })

  it('云端判空（UNPROCESSABLE_PACKAGE_EMPTY）：「上架」转禁用并出「先上传一个版本。」', async () => {
    // The list still shows an unyanked version — another session yanked it
    // since — so only the cloud's answer can tell.
    const posts = mountWith([DRAFT], () => errorResponse('UNPROCESSABLE_PACKAGE_EMPTY', 422))
    const publish = (await screen.findByRole('button', { name: '上架' })) as HTMLButtonElement
    expect(publish.disabled).toBe(false)
    expect(screen.queryByText('先上传一个版本。')).toBeNull()
    fireEvent.click(publish)
    await waitFor(() => expect(posts).toHaveLength(1))
    await waitFor(() => expect((screen.getByRole('button', { name: '上架' }) as HTMLButtonElement).disabled).toBe(true))
    expect(screen.getByText('先上传一个版本。')).toBeTruthy()
  })
})
