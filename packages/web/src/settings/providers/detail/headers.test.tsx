/*
 * Custom headers drawer (specs/web R60, card C5): tests adapted from the
 * list-mode subset of Cherry Studio ProviderCustomHeaderDrawer.test.tsx
 * (AGPL-3.0) rewritten for our write-only wholesale-replace protocol —
 * stored rows are name-only (values are never echoed, S-15 R48), the save
 * PATCHes the COMPLETE desired map, and keeping a stored header requires
 * retyping its value (the documented R60 limitation; upstream's JSON
 * merge-patch null deletion does not exist here).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initDetailI18n, renderDetail, providerPatches, type DetailWorld } from './harness.js'

beforeAll(async () => {
  await initDetailI18n()
})

afterEach(cleanup)

// R78 (card U3): the drawer opens from the API 地址 label row's 添加地址
// link — the old actions-row button is gone.
const headersButton = (): HTMLElement => screen.getByRole('button', { name: '添加地址' })
const saveButton = (): HTMLButtonElement => screen.getByRole('button', { name: '保存' }) as HTMLButtonElement
const addRowButton = (): HTMLElement => screen.getByRole('button', { name: '添加一行' })

const rows = (): HTMLElement[] => Array.from(document.querySelectorAll('[data-part="provider-header-row"]'))

/** The header rows live in the drawer portal — always query from document. */
function rowByName(name: string): HTMLElement {
  const row = rows().find((candidate) => candidate.getAttribute('data-name') === name)
  if (row === undefined) throw new Error(`no header row ${name}`)
  return row
}

function nameInput(row: HTMLElement): HTMLInputElement {
  return within(row).getByLabelText('请求头名称') as HTMLInputElement
}

function valueInput(row: HTMLElement): HTMLInputElement {
  return within(row).getByLabelText('请求头值') as HTMLInputElement
}

function removeButton(row: HTMLElement): HTMLElement {
  const name = row.getAttribute('data-name') ?? ''
  return within(row).getByRole('button', { name: name === '' ? '删除该行' : `删除 ${name}` })
}

/** Mounts the detail, types into the key field so ProvidersPage-style flows
 * stay realistic, opens the drawer and returns the recording world. */
async function openDrawer(overrides: Parameters<typeof renderDetail>[0] = {}, behavior: Parameters<typeof renderDetail>[1] = {}): Promise<DetailWorld> {
  const world = renderDetail(overrides, behavior)
  await screen.findByLabelText('密钥')
  fireEvent.click(headersButton())
  await screen.findByRole('dialog', { name: '自定义请求头' })
  return world
}

/** Adds one new row with the given name/value. */
function addRow(name: string, value: string): HTMLElement {
  fireEvent.click(addRowButton())
  const added = rows().at(-1)
  if (added === undefined) throw new Error('the added header row did not render')
  fireEvent.change(within(added).getByLabelText('请求头名称'), { target: { value: name } })
  fireEvent.change(within(added).getByLabelText('请求头值'), { target: { value } })
  return added
}

/**
 * vaul injects its slide keyframes at import time, so jsdom resolves an
 * animation-name on the closing drawer and radix Presence waits for the
 * animationend that jsdom never fires (it has no AnimationEvent at all).
 * Dispatch synthetic animationend events for both slide names — a real
 * browser runs the 0.5s exit animation and fires the same event.
 */
function settleDrawerClose(): void {
  const dialog = document.querySelector('[data-part="provider-headers-drawer"]')
  if (dialog === null) return
  const computed = window.getComputedStyle(dialog).animationName
  for (const animationName of new Set([computed, 'slideFromRight', 'slideToRight'])) {
    if (animationName === '' || animationName === 'none') continue
    const event = new Event('animationend')
    Object.defineProperty(event, 'animationName', { value: animationName })
    dialog.dispatchEvent(event)
  }
}

describe('ProviderDetail custom headers drawer (specs/web R60)', () => {
  it('the actions row opens the drawer with the purpose line and the add-row button (E105)', async () => {
    await openDrawer()
    expect(screen.getByText('自定义请求头随该提供商的每个上游请求一并发送，适合需要额外鉴权头的网关。')).toBeTruthy()
    expect(addRowButton()).toBeTruthy()
  })

  it('an empty drawer renders the empty-state text (E106 given)', async () => {
    await openDrawer()
    expect(document.querySelector('[data-part="provider-headers-empty"]')?.textContent).toBe('暂无自定义请求头。')
  })

  it('adding a row PATCHes exactly {"headers":{"X-Tenant":"t1"}} and closes with a toast (E106)', async () => {
    const world = await openDrawer()
    addRow('X-Tenant', 't1')
    fireEvent.click(saveButton())
    await waitFor(() => expect(providerPatches(world.requests)).toHaveLength(1))
    const patch = providerPatches(world.requests)[0]
    expect(JSON.parse(patch?.bodyText ?? '')).toEqual({ headers: { 'X-Tenant': 't1' } })
    // Success confirms with a toast and closes the drawer.
    expect(await screen.findByText('自定义请求头已保存')).toBeTruthy()
    settleDrawerClose()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '自定义请求头' })).toBeNull())
  })

  it('deleting the only stored header saves PATCH {"headers":{}} (E107, R48 clears-all)', async () => {
    const world = await openDrawer({ headerNames: ['X-Only'] })
    expect(rows()).toHaveLength(1)
    fireEvent.click(removeButton(rowByName('X-Only')))
    expect(rows()).toHaveLength(0)
    fireEvent.click(saveButton())
    await waitFor(() => expect(providerPatches(world.requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(world.requests)[0]?.bodyText ?? '')).toEqual({ headers: {} })
  })

  it('keeping a stored header requires retyping its value; the save is blocked until entered (E108 limitation)', async () => {
    const world = await openDrawer({ headerNames: ['X-Keep', 'X-Remove'] })
    fireEvent.click(removeButton(rowByName('X-Remove')))
    // X-Keep stays: name read-only, value unknown → save blocked + hint.
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    expect(document.querySelector('[data-part="headers-keep-hint"]')?.textContent).toContain(
      '服务端不回传已存的头值：保留已存头需重新输入其值，未勾选或删除的行保存后不再发送。',
    )
    expect(providerPatches(world.requests)).toHaveLength(0)
    // Retyping the stored header's value unblocks the save; the PATCH carries
    // the complete map, so X-Remove (absent) is deleted server-side.
    fireEvent.change(valueInput(rowByName('X-Keep')), { target: { value: 'v2' } })
    fireEvent.click(saveButton())
    await waitFor(() => expect(providerPatches(world.requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(world.requests)[0]?.bodyText ?? '')).toEqual({ headers: { 'X-Keep': 'v2' } })
  })

  it('stored rows show a read-only name and an always-empty masked value (E109, values are write-only)', async () => {
    await openDrawer({ headerNames: ['X-Auth'] })
    const row = rowByName('X-Auth')
    expect(nameInput(row).value).toBe('X-Auth')
    expect(nameInput(row).hasAttribute('disabled')).toBe(true)
    const value = valueInput(row)
    expect(value.value).toBe('')
    expect(value.type).toBe('password')
    expect(value.placeholder).toBe('已存储（不可读取）')
    // Typing reveals the eye toggle; the draft goes plaintext only on demand.
    fireEvent.change(value, { target: { value: 'retyped' } })
    fireEvent.click(within(row).getByRole('button', { name: '显示请求头值' }))
    expect((within(row).getByLabelText('请求头值') as HTMLInputElement).type).toBe('text')
    fireEvent.click(within(row).getByRole('button', { name: '隐藏请求头值' }))
    expect((within(row).getByLabelText('请求头值') as HTMLInputElement).type).toBe('password')
  })

  it('a stored forbidden name renders the managed hint on a disabled row (E110)', async () => {
    await openDrawer({ headerNames: ['Authorization'] })
    const forbidden = rowByName('Authorization')
    expect(nameInput(forbidden).hasAttribute('disabled')).toBe(true)
    expect(within(forbidden).getByText('由系统管理')).toBeTruthy()
  })

  it('typing a forbidden name into a new row disables it with the hint and drops it from the map (E110)', async () => {
    const world = await openDrawer()
    addRow('Authorization', '')
    const forbidden = rowByName('Authorization')
    expect(nameInput(forbidden).hasAttribute('disabled')).toBe(true)
    expect(within(forbidden).getByText('由系统管理')).toBeTruthy()
    // The forbidden row cannot block a valid sibling's save.
    addRow('X-Ok', '1')
    fireEvent.click(saveButton())
    await waitFor(() => expect(providerPatches(world.requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(world.requests)[0]?.bodyText ?? '')).toEqual({ headers: { 'X-Ok': '1' } })
  })

  it('an unchecked row stays out of the saved map (E111)', async () => {
    const world = await openDrawer()
    addRow('X-A', 'a')
    addRow('X-B', 'b')
    fireEvent.click(within(rowByName('X-B')).getByRole('checkbox', { name: '发送该请求头' }))
    fireEvent.click(saveButton())
    await waitFor(() => expect(providerPatches(world.requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(world.requests)[0]?.bodyText ?? '')).toEqual({ headers: { 'X-A': 'a' } })
  })

  it('invalid or duplicate checked names block the save with the inline reason (E112)', async () => {
    const world = await openDrawer()
    addRow('bad name', 'v')
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    expect(document.querySelector('[data-part="headers-keep-hint"]')?.textContent).toBe('请求头名称无效')
    expect(providerPatches(world.requests)).toHaveLength(0)
    // Fix the name, then introduce a duplicate → the reason flips.
    fireEvent.change(nameInput(rowByName('bad name')), { target: { value: 'X-A' } })
    addRow('X-A', 'w')
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    expect(document.querySelector('[data-part="headers-keep-hint"]')?.textContent).toBe('请求头名称重复')
    // Removing the duplicate (the second row) unblocks the save.
    const duplicates = rows().filter((row) => row.getAttribute('data-name') === 'X-A')
    const duplicate = duplicates[1]
    if (duplicate === undefined) throw new Error('expected two X-A rows')
    fireEvent.click(removeButton(duplicate))
    fireEvent.click(saveButton())
    await waitFor(() => expect(providerPatches(world.requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(world.requests)[0]?.bodyText ?? '')).toEqual({ headers: { 'X-A': 'v' } })
  })

  it('a failed save keeps the drawer open with the draft and shows the inline error (R60 failure path)', async () => {
    const world = await openDrawer({}, { patchStatus: 500 })
    addRow('X-A', 'a')
    fireEvent.click(saveButton())
    await waitFor(() => expect(providerPatches(world.requests)).toHaveLength(1))
    expect((await screen.findByText('保存失败，请重试。')).getAttribute('data-part')).toBe('headers-save-error')
    // Drawer stays open; the draft is intact for a retry.
    expect(screen.queryByRole('dialog', { name: '自定义请求头' })).not.toBeNull()
    expect(nameInput(rowByName('X-A')).value).toBe('X-A')
  })

  it('cancel closes the drawer without any request', async () => {
    const world = await openDrawer({ headerNames: ['X-Only'] })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    settleDrawerClose()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '自定义请求头' })).toBeNull())
    expect(providerPatches(world.requests)).toHaveLength(0)
  })

  it('header-name helpers: RFC 9110 tokens and the four reserved names (unit)', async () => {
    const { isTokenHeaderName, isForbiddenHeaderName } = await import('./headers.js')
    expect(isTokenHeaderName('X-Tenant-Id_2')).toBe(true)
    expect(isTokenHeaderName('X-Gateway.Token~v!')).toBe(true)
    expect(isTokenHeaderName('bad name')).toBe(false)
    expect(isTokenHeaderName('header:value')).toBe(false)
    expect(isTokenHeaderName('')).toBe(false)
    expect(isTokenHeaderName('中文')).toBe(false)
    expect(isForbiddenHeaderName('Authorization')).toBe(true)
    expect(isForbiddenHeaderName('CONTENT-LENGTH')).toBe(true)
    expect(isForbiddenHeaderName('host')).toBe(true)
    expect(isForbiddenHeaderName('Content-Type')).toBe(true)
    expect(isForbiddenHeaderName('X-Ok')).toBe(false)
  })
})
