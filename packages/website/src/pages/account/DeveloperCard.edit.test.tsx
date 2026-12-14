import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PublisherPackage } from '@infinia/v2-protocol'

import { DEFAULT_SITE_CONFIG } from '../../lib/site.js'
import { DeveloperCard } from './DeveloperCard.js'
import { buildCreateBody, buildUpdateBody, formInputOf, parseTags, packageFormErrors, type PackageFormInput } from './model.js'
import { DEMO_PACKAGE, PUBLISHER_ACCOUNT, errorResponse, jsonResponse, stubFetch, withSite } from './test-utils.js'

/*
 * The edit form and the tags field (specs/website R21 as revised on
 * 2026-12-12, E16 "编辑" steps): one shared form for create and edit, the
 * PATCH carrying only changed fields, read-only id, tags parsing and
 * validation, and the row-end Edit button available on every status.
 */

interface Recorded {
  method: string
  url: string
  body: unknown
}

/** Mounts the developer card with `items`; records every write call. */
function mountWith(items: PublisherPackage[], onWrite?: (call: Recorded) => Response): Recorded[] {
  const calls: Recorded[] = []
  stubFetch((url, init) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/v1/store/publisher/packages' && method === 'GET') {
      return jsonResponse({ items, nextCursor: null })
    }
    if (method !== 'GET') {
      const call: Recorded = { method, url, body: JSON.parse(String(init?.body)) }
      calls.push(call)
      return onWrite === undefined ? errorResponse('INTERNAL_ERROR', 500) : onWrite(call)
    }
    throw new Error(`unexpected ${url}`)
  })
  withSite(<DeveloperCard />, { bootstrap: { config: DEFAULT_SITE_CONFIG, account: PUBLISHER_ACCOUNT } })
  return calls
}

function fill(field: string, value: string): void {
  fireEvent.change(screen.getByLabelText(field), { target: { value } })
}

async function openEdit(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }))
  await screen.findByLabelText('标签')
}

const SUSPENDED: PublisherPackage = { ...DEMO_PACKAGE, status: 'suspended' }

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('E16 编辑包与标签', () => {
  it('编辑：PATCH 恰带改动的字段，行内名称更新、表单收起', async () => {
    const saved: PublisherPackage = { ...DEMO_PACKAGE, name: 'Demo 2', tags: ['docs', 'writing'] }
    const calls = mountWith([DEMO_PACKAGE], () => jsonResponse(saved))
    await openEdit()
    fill('名称', 'Demo 2')
    fill('标签', 'docs, writing')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.method).toBe('PATCH')
    expect(calls[0]?.url).toBe('/api/v1/store/publisher/packages/app.infinia.demo')
    expect(calls[0]?.body).toEqual({ name: 'Demo 2', tags: ['docs', 'writing'] })
    expect(await screen.findByText('Demo 2')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
    expect(screen.queryByLabelText('标签')).toBeNull()
  })

  it('编辑：什么都不改时「保存」禁用，点击不发请求', async () => {
    const calls = mountWith([DEMO_PACKAGE])
    await openEdit()
    const save = (screen.getByRole('button', { name: '保存' }) as HTMLButtonElement)
    expect(save.disabled).toBe(true)
    fireEvent.click(save)
    expect(calls).toHaveLength(0)
  })

  it('编辑：「取消」收起表单且不发请求', async () => {
    const calls = mountWith([DEMO_PACKAGE])
    await openEdit()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('已停用的包同样有「编辑」，能保存', async () => {
    const saved: PublisherPackage = { ...SUSPENDED, name: 'Demo 2' }
    const calls = mountWith([SUSPENDED], () => jsonResponse(saved))
    await openEdit()
    fill('名称', 'Demo 2')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.body).toEqual({ name: 'Demo 2' })
    expect(await screen.findByText('Demo 2')).toBeTruthy()
    expect(screen.getByText('已被停用，请联系站点管理员。')).toBeTruthy()
  })

  it('编辑模式下包 id 只读', async () => {
    mountWith([DEMO_PACKAGE])
    await openEdit()
    const id = screen.getByLabelText('包 id') as HTMLInputElement
    expect(id.disabled).toBe(true)
    expect(id.value).toBe('app.infinia.demo')
  })

  it('新建：标签不合规在字段下报错且不发请求；合法去重后进正文', async () => {
    const calls = mountWith([], () => jsonResponse(DEMO_PACKAGE))
    fireEvent.click(await screen.findByRole('button', { name: '新建插件' }))
    fill('包 id', 'app.infinia.demo')
    fill('名称', 'Demo')
    fill('一句话', 'A demo.')
    fill('标签', 'Docs')
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(calls).toHaveLength(0)
    const tagsField = screen.getByLabelText('标签').closest('div')
    if (tagsField === null) throw new Error('no tags field')
    expect(within(tagsField).getByRole('alert').textContent).toContain('每项只能用小写字母')
    fill('标签', 'docs, docs')
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.body).toEqual({ id: 'app.infinia.demo', name: 'Demo', summary: 'A demo.', description: '', category: 'productivity', tags: ['docs'] })
  })

  it('编辑：INVALID_BODY 指明字段时报错落在该字段下', async () => {
    const calls = mountWith([DEMO_PACKAGE], () =>
      new Response(JSON.stringify({ error: { code: 'INVALID_BODY', message: 'bad body', details: { path: 'name' } } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    await openEdit()
    fill('名称', 'x')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    const nameField = screen.getByLabelText('名称').closest('div')
    if (nameField === null) throw new Error('no name field')
    expect(within(nameField).getByRole('alert').textContent).toBe('名称需为 1–80 个字符。')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('同一时间只开一张表单：打开「编辑」时点「新建插件」收起编辑', async () => {
    mountWith([DEMO_PACKAGE])
    await openEdit()
    fireEvent.click(screen.getByRole('button', { name: '新建插件' }))
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
    expect(screen.getByRole('button', { name: '创建' })).toBeTruthy()
    const ids = screen.getAllByLabelText('包 id') as HTMLInputElement[]
    expect(ids).toHaveLength(1)
    expect(ids[0]?.disabled).toBe(false)
  })
})

describe('我的插件表的图标格', () => {
  it('没有表情图标的包显示名称首字，而不是一个空格子', async () => {
    const calls: Recorded[] = []
    mountWith([{ ...DEMO_PACKAGE, name: 'Doc Tools', iconEmoji: null }], (call) => {
      calls.push(call)
      return jsonResponse(DEMO_PACKAGE)
    })
    await screen.findByRole('button', { name: '版本' })
    const iconCell = document.querySelector('tbody tr td')
    expect(iconCell?.textContent).toBe('D')
  })
})

describe('model：buildUpdateBody / parseTags / 校验', () => {
  const INITIAL: PublisherPackage = { ...DEMO_PACKAGE, tags: ['docs'], homepage: 'https://demo.example' }

  it('buildUpdateBody：无改动 → null', () => {
    expect(buildUpdateBody(formInputOf(INITIAL), INITIAL)).toBeNull()
  })

  it('buildUpdateBody：只改名称与标签 → 正文恰为两个字段', () => {
    const form: PackageFormInput = { ...formInputOf(INITIAL), name: 'Demo 2', tags: 'docs, writing' }
    expect(buildUpdateBody(form, INITIAL)).toEqual({ name: 'Demo 2', tags: ['docs', 'writing'] })
  })

  it('buildUpdateBody：清空主页发空串，清空标签发空数组', () => {
    expect(buildUpdateBody({ ...formInputOf(INITIAL), homepage: '' }, INITIAL)).toEqual({ homepage: '' })
    expect(buildUpdateBody({ ...formInputOf(INITIAL), tags: '' }, INITIAL)).toEqual({ tags: [] })
  })

  it('buildUpdateBody：改图标发新值，清空图标发空串（与清空链接相同）', () => {
    const WITH_ICON: PublisherPackage = { ...INITIAL, iconEmoji: '📘' }
    expect(buildUpdateBody({ ...formInputOf(WITH_ICON), iconEmoji: '' }, WITH_ICON)).toEqual({ iconEmoji: '' })
    expect(buildUpdateBody({ ...formInputOf(INITIAL), iconEmoji: ' 📗 ' }, INITIAL)).toEqual({ iconEmoji: '📗' })
    expect(buildUpdateBody(formInputOf(WITH_ICON), WITH_ICON)).toBeNull()
  })

  it('parseTags：中文逗号切分、去空、去重', () => {
    expect(parseTags('docs, docs')).toEqual(['docs'])
    expect(parseTags('a，b')).toEqual(['a', 'b'])
    expect(parseTags(' docs , ,writing,')).toEqual(['docs', 'writing'])
    expect(parseTags('')).toEqual([])
  })

  it('packageFormErrors：大小写、九项、2048 都不合规；编辑模式不校验 id', () => {
    expect(packageFormErrors({ ...formInputOf(DEMO_PACKAGE), tags: 'Docs' })).toContain('tags')
    expect(packageFormErrors({ ...formInputOf(DEMO_PACKAGE), tags: 'a,b,c,d,e,f,g,h,i' })).toContain('tags')
    expect(packageFormErrors({ ...formInputOf(DEMO_PACKAGE), tags: 'docs, writing' })).not.toContain('tags')
    expect(
      packageFormErrors({ ...formInputOf(DEMO_PACKAGE), homepage: `https://x/${'a'.repeat(2048)}` }),
    ).toContain('homepage')
    const badId: PackageFormInput = { ...formInputOf(DEMO_PACKAGE), id: 'acme.demo' }
    expect(packageFormErrors(badId)).toContain('id')
    expect(packageFormErrors(badId, true)).not.toContain('id')
  })

  it('buildCreateBody：标签为空不带 tags 键，非空带解析结果', () => {
    const empty = buildCreateBody({ ...formInputOf(DEMO_PACKAGE), tags: '' })
    expect(Object.keys(empty)).not.toContain('tags')
    expect(buildCreateBody({ ...formInputOf(DEMO_PACKAGE), tags: 'docs, writing' }).tags).toEqual(['docs', 'writing'])
  })
})
