/*
 * SandboxPicker acceptance (card F2.12): three levels in the menu, the
 * non-escalation levels fire onChange immediately, 完全访问 first shows the
 * four-point risk confirmation — cancelling fires nothing and leaves the
 * controlled selection untouched, confirming reports
 * onChange('full-access', true) — and the pill reads danger-colored while
 * the session is on full access.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SandboxLevel } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { installMenuDomStubs, renderWithHeaderProviders } from './harness.js'
import { SandboxPicker } from './SandboxPicker.js'

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

function setup(value: SandboxLevel): { onChange: ReturnType<typeof vi.fn> } {
  const onChange = vi.fn()
  renderWithHeaderProviders(<SandboxPicker value={value} onChange={onChange} />)
  return { onChange }
}

async function openMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: '沙箱级别' }), { key: 'Enter' })
  await screen.findByRole('menu')
}

const RISK_1 = '① 运行命令不再弹审批，包括删除文件、安装依赖的命令'
const RISK_2 = '② 可以读写工作区之外的文件'
const RISK_3 = '③ 联网请求不再提示'
const RISK_4 = '④ 这个设置只对当前会话生效，新会话会回到默认级别'

describe('SandboxPicker', () => {
  it('renders the three levels with the current one checked', async () => {
    setup('workspace-write')
    await openMenu()
    const readOnly = screen.getByRole('menuitemradio', { name: '只读' })
    const write = screen.getByRole('menuitemradio', { name: '工作区可写' })
    const full = screen.getByRole('menuitemradio', { name: '完全访问' })
    expect(write.getAttribute('aria-checked')).toBe('true')
    expect(readOnly.getAttribute('aria-checked')).toBe('false')
    expect(full.getAttribute('aria-checked')).toBe('false')
  })

  it('fires onChange immediately for a level below full access', async () => {
    const { onChange } = setup('workspace-write')
    await openMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '只读' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('read-only', false)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks before full access; cancelling fires nothing and keeps the level', async () => {
    const { onChange } = setup('workspace-write')
    await openMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '完全访问' }))
    const dialog = await screen.findByRole('dialog')
    // The four risk points render as the confirm dialog's bullet items list.
    const items = Array.from(dialog.querySelectorAll('li')).map((li) => li.textContent)
    expect(items).toEqual([RISK_1, RISK_2, RISK_3, RISK_4])
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onChange).not.toHaveBeenCalled()
    // The controlled radio never moved: reopening still checks 工作区可写.
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: '工作区可写' }).getAttribute('aria-checked')).toBe('true')
  })

  it('reports onChange("full-access", true) after the user confirms', async () => {
    const { onChange } = setup('workspace-write')
    await openMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '完全访问' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '确认切换' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(onChange).toHaveBeenCalledWith('full-access', true)
  })

  it('colors the pill with the danger token while on full access', () => {
    setup('full-access')
    const pill = screen.getByRole('button', { name: '沙箱级别' })
    expect(pill.getAttribute('data-value')).toBe('full-access')
    // Icon and label inherit the danger token from the pill button.
    expect(pill.className).toContain('--danger')
    expect(pill.textContent).toBe('完全访问')
  })

  it('renders the pill neutral on the lower levels', () => {
    setup('read-only')
    const pill = screen.getByRole('button', { name: '沙箱级别' })
    expect(pill.className).not.toContain('--danger')
    expect(screen.getByText('只读')).toBeTruthy()
  })

  // Card U-B (2026-12-14, Cherry ConversationTopBarPortal +
  // ComposerControlScaffolding): 28px entry, 6px side padding, 12px medium
  // foreground label; the shield keeps its success state color while the
  // chevron rides one muted step (--text-2).
  it('presents the pill as a 28px Cherry entry with a muted chevron (card U-B)', () => {
    setup('read-only')
    const pill = screen.getByRole('button', { name: '沙箱级别' })
    expect(pill.className).toContain('h-[28px]')
    expect(pill.className).toContain('px-1.5')
    expect(pill.className).toContain('font-medium')
    expect(pill.className).toContain('text-[color:var(--text)]')
    expect(pill.innerHTML).toContain('text-[color:var(--success)]')
    expect(pill.querySelector('[class*="--text-2"]')).not.toBeNull()
  })
})
