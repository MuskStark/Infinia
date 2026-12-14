import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PackageVersion, PublisherPackage } from '@infinia/v2-protocol'

import { DEFAULT_SITE_CONFIG } from '../../lib/site.js'
import { DeveloperCard } from './DeveloperCard.js'
import { latestVersionOf, versionUploadUrl } from './model.js'
import { DEMO_PACKAGE, PUBLISHER_ACCOUNT, jsonResponse, stubFetch, withSite } from './test-utils.js'

/*
 * The developer card (specs/website E16, R21): creating a package with
 * exactly the filled fields, refusing an illegal package id without a
 * request, and uploading a version as raw bytes with visible progress.
 */

interface Recorded {
  url: string
  method: string
  body: unknown
}

function mountWithPackages(items: PublisherPackage[]) {
  const posts: Recorded[] = []
  stubFetch((url, init) => {
    if (url === '/api/v1/store/publisher/packages' && (init?.method ?? 'GET') === 'GET') {
      return jsonResponse({ items, nextCursor: null })
    }
    if (url === '/api/v1/store/publisher/packages' && init?.method === 'POST') {
      posts.push({ url, method: 'POST', body: JSON.parse(String(init.body)) })
      return jsonResponse(items[0], 201)
    }
    throw new Error(`unexpected ${url}`)
  })
  withSite(<DeveloperCard />, { bootstrap: { config: DEFAULT_SITE_CONFIG, account: PUBLISHER_ACCOUNT } })
  return posts
}

function fill(field: string, value: string): void {
  fireEvent.change(screen.getByLabelText(field), { target: { value } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('E16 新建插件与上传版本', () => {
  it('创建：正文恰含填了的字段，表里多一行「草稿」，表单关闭', async () => {
    const items: PublisherPackage[] = [DEMO_PACKAGE]
    const posts = mountWithPackages(items)
    await waitFor(() => expect(screen.getAllByText('Demo').length).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: '新建插件' }))
    fill('包 id', 'app.infinia.demo')
    fill('名称', 'Demo')
    fill('一句话', 'A demo.')
    fireEvent.change(screen.getByLabelText('分类'), { target: { value: 'developer-tools' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]?.body).toEqual({ id: 'app.infinia.demo', name: 'Demo', summary: 'A demo.', description: '', category: 'developer-tools' })
    await waitFor(() => expect(screen.getAllByText('Demo').length).toBe(2))
    expect(screen.getAllByText('草稿').length).toBe(2)
    expect(screen.queryByLabelText('包 id')).toBeNull()
  })

  it('包 id 不合法：不调接口，字段下出现错误文字', async () => {
    const items: PublisherPackage[] = [DEMO_PACKAGE]
    const posts = mountWithPackages(items)
    await waitFor(() => expect(screen.getAllByText('Demo').length).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: '新建插件' }))
    fill('包 id', 'acme.demo')
    fill('名称', 'Demo')
    fill('一句话', 'A demo.')
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(posts).toHaveLength(0)
    expect(screen.getByRole('alert').textContent).toContain('包 id')
  })

  it('上传新版本：POST 文件字节带进度，成功后表内最新版本更新', async () => {
    const items: PublisherPackage[] = [DEMO_PACKAGE]
    mountWithPackages(items)
    await waitFor(() => expect(screen.getByText('1.0.0')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '上传新版本' }))

    const file = new File(['abc'], 'demo.ipk', { type: 'application/octet-stream' })
    fireEvent.change(screen.getByLabelText('选择 .ipk 文件'), { target: { files: [file] } })
    expect(screen.getByRole('button', { name: 'demo.ipk' })).toBeTruthy()
    fill('变更记录', 'First')

    class FakeXHR {
      static last: FakeXHR | undefined
      status = 0
      responseText = ''
      withCredentials = false
      method = ''
      url = ''
      headers: Record<string, string> = {}
      sent: Blob | undefined
      upload = { onprogress: null as ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null }
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor() {
        FakeXHR.last = this
      }
      open(method: string, url: string): void {
        this.method = method
        this.url = url
      }
      setRequestHeader(name: string, value: string): void {
        this.headers[name] = value
      }
      send(body: Blob): void {
        this.sent = body
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXHR)

    fireEvent.click(screen.getByRole('button', { name: '上传' }))
    const xhr = FakeXHR.last
    expect(xhr?.method).toBe('POST')
    expect(xhr?.url).toBe('/api/v1/store/publisher/packages/app.infinia.demo/versions?changelog=First')
    expect(xhr?.headers['Content-Type']).toBe('application/octet-stream')
    expect(await xhr?.sent?.text()).toBe('abc')

    act(() => xhr?.upload.onprogress?.({ lengthComputable: true, loaded: 2, total: 4 }))
    expect(screen.getByRole('button', { name: '上传中 50%' })).toBeTruthy()

    const next: PackageVersion = { version: '1.0.1', changelog: 'First', sha256: 'ab'.repeat(32), size: 3, permissions: [], yanked: false, createdAt: '2026-12-12T00:00:00.000Z' }
    items[0] = { ...DEMO_PACKAGE, versions: [next, ...DEMO_PACKAGE.versions] }
    if (xhr === undefined) throw new Error('xhr missing')
    xhr.status = 201
    xhr.responseText = JSON.stringify(next)
    xhr.onload?.()
    await waitFor(() => expect(screen.getByText('1.0.1')).toBeTruthy())
  })
})

describe('model', () => {
  it('最新版本取 SemVer 最高的一个', () => {
    const versions = [
      { version: '0.9.1' },
      { version: '1.0.10' },
      { version: '1.0.2' },
    ] as unknown as PublisherPackage['versions']
    expect(latestVersionOf({ ...DEMO_PACKAGE, versions })?.version).toBe('1.0.10')
    expect(latestVersionOf({ ...DEMO_PACKAGE, versions: [] })).toBeNull()
  })

  it('上传地址带 changelog 查询串，为空时不带', () => {
    expect(versionUploadUrl('app.infinia.demo', '')).toBe('/api/v1/store/publisher/packages/app.infinia.demo/versions')
    expect(versionUploadUrl('app.infinia.demo', 'First')).toBe('/api/v1/store/publisher/packages/app.infinia.demo/versions?changelog=First')
    expect(versionUploadUrl('app.infinia.demo', 'a b&c')).toBe('/api/v1/store/publisher/packages/app.infinia.demo/versions?changelog=a%20b%26c')
  })
})
