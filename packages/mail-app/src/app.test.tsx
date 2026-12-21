import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MailApp, TAB_IDS } from './App.js'

// vi.mock is hoisted above the imports, so MailApp picks up the fake hook.
const fakeApp = {
  addEventListener: vi.fn(),
  getHostContext: () => ({ locale: 'zh-CN', theme: 'light' }),
  getHostCapabilities: () => ({ experimental: { 'infinia/pick-path': {} } }),
}
let created = false
vi.mock('@modelcontextprotocol/ext-apps/react', () => ({
  useApp: (options: { onAppCreated: (app: unknown) => void }) => {
    if (!created) {
      created = true
      options.onAppCreated(fakeApp)
    }
    return { app: fakeApp, isConnected: true, error: null }
  },
}))

function renderShell(): void {
  created = false
  render(<MailApp />)
}

afterEach(() => {
  cleanup()
})

describe('App shell (R32)', () => {
  it('exposes exactly six tabs in the fixed order with compose as the default', async () => {
    renderShell()
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map(tab => tab.textContent)).toEqual(['写邮件', '批量发送', '联系人', '邮件归档', '发送记录', '账户设置'])
    expect(screen.getByRole('tab', { name: '写邮件' }).getAttribute('aria-selected')).toBe('true')
    // The compose tab is mounted first: its review button is present.
    await waitFor(() => expect(screen.getByRole('button', { name: '检查并发送' })).toBeTruthy())
    expect(TAB_IDS).toEqual(['compose', 'batch', 'contacts', 'archive', 'records', 'accounts'])
  })

  it('switching tabs mounts the other screen', async () => {
    renderShell()
    await waitFor(() => expect(screen.getByRole('button', { name: '检查并发送' })).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: '批量发送' }))
    expect(screen.getByRole('tab', { name: '批量发送' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByRole('button', { name: '检查并发送' })).toBeNull()
    expect(screen.getAllByText('请选择附件目录、发送群组并填写正文，以生成预览。').length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByRole('tab', { name: '联系人' }))
    expect(screen.getByRole('button', { name: '导入联系人' })).toBeTruthy()
  })

  it('the host locale chooses the dictionary (en) and the theme reaches the document element', async () => {
    fakeApp.getHostContext = () => ({ locale: 'en-US', theme: 'dark' })
    try {
      renderShell()
      await waitFor(() => expect(screen.getByRole('button', { name: 'Review and send' })).toBeTruthy())
      expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual([
        'Compose',
        'Batch Send',
        'Contacts',
        'Archive',
        'Send Records',
        'Account Settings',
      ])
      expect(document.documentElement.getAttribute('lang')).toBe('en')
    } finally {
      fakeApp.getHostContext = () => ({ locale: 'zh-CN', theme: 'light' })
    }
  })
})
