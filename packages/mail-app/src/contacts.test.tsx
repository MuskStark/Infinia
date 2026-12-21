import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MailBridgeProvider } from './bridge/react.js'
import { zh } from './i18n/zh.js'
import { renderInFrame, makeBridge, ok, ACCOUNTS } from './TestSupport.js'
import { ContactsTab } from './tabs/ContactsTab.js'
import { contactsTemplateCsv, downloadContactsTemplate } from './tabs/ImportDialog.js'

const dict = zh

const CONTACTS = [
  { id: 'c1', email: 'carol@x.com', nickname: 'Carol', notes: '', tagIds: ['t1'] },
  { id: 'c2', email: 'bob@x.com', nickname: '', notes: 'x', tagIds: ['t1', 't2', 't3'] },
]

const TAGS = [
  { id: 't1', name: 'VIP' },
  { id: 't2', name: 'Customer' },
  { id: 't3', name: 'Sales' },
]

function renderContacts(bridge = makeBridge()): ReturnType<typeof renderInFrame> {
  return renderInFrame(
    <MailBridgeProvider client={bridge}>
      <ContactsTab dict={dict} closeLabel={dict['common.close']} />
    </MailBridgeProvider>,
  )
}

/** A bridge whose contactsQuery/tagsList return the seeded data. */
function seededBridge(overrides = {}): ReturnType<typeof makeBridge> {
  return makeBridge({
    contactsQuery: vi.fn(() => Promise.resolve(ok({ contacts: CONTACTS }))),
    tagsList: vi.fn(() => Promise.resolve(ok({ tags: TAGS }))),
    ...overrides,
  })
}

afterEach(() => {
  cleanup()
})

describe('contacts tab (R37)', () => {
  it('lists contacts with at most 2 tag chips + overflow chip carrying the full list as tooltip', async () => {
    const bridge = seededBridge()
    renderContacts(bridge)
    await waitFor(() => expect(screen.getByText('Carol')).toBeTruthy())
    expect(screen.getAllByText('bob@x.com').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByTitle('VIP, Customer, Sales').textContent).toBe('+1')
    expect(screen.getAllByText('VIP').length).toBeGreaterThanOrEqual(1)
  })

  it('bulk assign is disabled without a selection and calls tags_assign with the chosen pairs', async () => {
    const bridge = seededBridge()
    renderContacts(bridge)
    await waitFor(() => expect(screen.getByText('Carol')).toBeTruthy())
    const assignButtons = () =>
      screen
        .getAllByRole('button', { name: '批量添加标签' })
        .filter(el => (el as HTMLButtonElement).className.includes('ml-btn')) as HTMLButtonElement[]
    const assign = assignButtons()[0] as HTMLButtonElement
    expect(assign.disabled).toBe(true)

    fireEvent.click(screen.getByRole('checkbox', { name: 'carol@x.com' }))
    // The first matching button is the tag multi-select trigger, the second is the assign button.
    const [assignTrigger] = screen.getAllByRole('button', { name: '批量添加标签' })
    fireEvent.click(assignTrigger as Element)
    fireEvent.click(screen.getByRole('option', { name: 'Sales' }))
    expect(assign.disabled).toBe(false)
    fireEvent.click(assign)
    await waitFor(() => expect(vi.mocked(bridge.tagsAssign)).toHaveBeenCalledWith(['c1'], ['t3']))
  })

  it('contact delete goes through the confirm dialog', async () => {
    const bridge = seededBridge()
    renderContacts(bridge)
    await waitFor(() => expect(screen.getByText('Carol')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: `${dict['common.delete']}: carol@x.com` }))
    expect(screen.getByRole('dialog', { name: '删除联系人' })).toBeTruthy()
    expect(screen.getByText('确定删除该联系人吗？')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    await waitFor(() => expect(vi.mocked(bridge.contactDelete)).toHaveBeenCalledWith('c1'))
  })

  it('the contact form saves a new contact and a tag through the manager', async () => {
    const bridge = seededBridge()
    renderContacts(bridge)
    await waitFor(() => expect(screen.getByText('Carol')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'New@X.com ' } })
    fireEvent.change(screen.getByLabelText('姓名'), { target: { value: 'New' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(vi.mocked(bridge.contactSave)).toHaveBeenCalledWith(expect.objectContaining({ email: 'new@x.com', nickname: 'New' })),
    )

    fireEvent.change(screen.getByLabelText('新标签'), { target: { value: 'Partner' } })
    fireEvent.click(screen.getByRole('button', { name: '添加' }))
    await waitFor(() => expect(vi.mocked(bridge.tagSave)).toHaveBeenCalledWith({ name: 'Partner' }))
  })
})

describe('import dialog (R37, digest tests 42)', () => {
  it('refuses to preview without a file, then runs the two steps with identical duplicate mode', async () => {
    const bridge = seededBridge({
      contactsImportPreview: vi.fn(() =>
        ok({ rowsTotal: 3, rowsValid: 2, created: 2, merged: 1, skipped: 0, createdTags: ['East'], errors: [{ row: 4, message: '缺少邮箱地址' }] }),
      ),
      contactsImportCommit: vi.fn(() => ok({ created: 2, merged: 1, skipped: 0, tagsCreated: 1, tagsAssigned: 3, errors: [] })),
    })
    renderContacts(bridge)
    await waitFor(() => expect(screen.getByText('Carol')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '导入联系人' }))
    expect(screen.getByRole('dialog', { name: '导入联系人' })).toBeTruthy()

    // Step 1 without a file: the verbatim refusal, no RPC.
    fireEvent.click(screen.getByRole('button', { name: '预览' }))
    // The file placeholder and the refusal alert both show the verbatim text.
    expect(screen.getAllByText('尚未选择文件').length).toBeGreaterThanOrEqual(2)
    expect(vi.mocked(bridge.contactsImportPreview)).not.toHaveBeenCalled()

    // Choose a file, preview.
    vi.mocked(bridge.pickPath).mockResolvedValue('/x/contacts.csv')
    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    await waitFor(() => expect(screen.getByText('/x/contacts.csv')).toBeTruthy())
    fireEvent.click(screen.getByRole('radio', { name: '覆盖' }))
    fireEvent.click(screen.getByRole('button', { name: '预览' }))
    await waitFor(() => expect(screen.getByText('解析 3 行 · 有效 2 行 · 错误 1 处')).toBeTruthy())
    expect(screen.getByText('4: 缺少邮箱地址')).toBeTruthy()
    expect(screen.getByText('将创建 1 个标签：East')).toBeTruthy()

    // Commit with the same options (overwrite).
    fireEvent.click(screen.getByRole('button', { name: '确认导入' }))
    await waitFor(() => expect(vi.mocked(bridge.contactsImportCommit)).toHaveBeenCalledWith({ sourceFile: '/x/contacts.csv', duplicateMode: 'overwrite' }))
    expect(screen.getByText('新建 2，合并 1，跳过 0；新建标签 1 个')).toBeTruthy()

    // The list reloads after import.
    await waitFor(() => expect(vi.mocked(bridge.contactsQuery).mock.calls.length).toBeGreaterThanOrEqual(2))
  })

  it('back returns to step 1 keeping the chosen file', async () => {
    const bridge = seededBridge({
      contactsImportPreview: vi.fn(() => ok({ rowsTotal: 1, rowsValid: 1, created: 1, merged: 0, skipped: 0, createdTags: [], errors: [] })),
    })
    renderContacts(bridge)
    await waitFor(() => expect(screen.getByText('Carol')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '导入联系人' }))
    vi.mocked(bridge.pickPath).mockResolvedValue('/x/c.csv')
    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    await waitFor(() => expect(screen.getByText('/x/c.csv')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '预览' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '确认导入' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(screen.getByText('/x/c.csv')).toBeTruthy()
    expect(screen.getByRole('button', { name: '预览' })).toBeTruthy()
  })
})

describe('contacts template (digest §8)', () => {
  it('is UTF-8 BOM + CRLF with the alias-compatible header and the two example rows', () => {
    const csv = contactsTemplateCsv()
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv.includes('\r\n')).toBe(true)
    expect(csv.includes('\n\n')).toBe(false)
    const lines = csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n')
    expect(lines[0]).toBe('email,name,notes,tags')
    expect(lines[1]).toBe('alice@example.com,Alice Chen,Big client,Marketing|VIP')
    expect(lines[2]).toBe('bob@example.com,Bob Stone,,Sales;Priority')
  })

  it('downloads through a Blob anchor named contacts-template.csv', () => {
    const created: Blob[] = []
    const revoke = vi.fn()
    const original = URL.createObjectURL
    URL.createObjectURL = ((blob: Blob) => {
      created.push(blob)
      return 'blob:fake'
    }) as typeof URL.createObjectURL
    URL.revokeObjectURL = revoke as typeof URL.revokeObjectURL
    const anchor = document.createElement('a')
    const clicks = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      anchor.download = this.download
    })
    downloadContactsTemplate()
    URL.createObjectURL = original
    expect(created).toHaveLength(1)
    expect(revoke).toHaveBeenCalledWith('blob:fake')
    expect(anchor.download).toBe('contacts-template.csv')
    clicks.mockRestore()
  })
})
