// Card F2.8 acceptance: the three decisions each fire one onResolve with that
// decision (the entry id rides on the card root for the shell to correlate),
// options the server did not offer render no button, buttons disable while a
// decision is in flight, and resolved entries switch to the retained
// 已允许 / 已拒绝 line with per-`by` wording (user / timeout / cancel).
// Card U-F moved the pending card into the composer slot, so the old
// composer-blocked hint (and its i18n key) is gone — the card is the
// interface; the slot-level keys are PendingRequestSlot's tests.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  ApprovalCard,
  type ApprovalCardData,
  type ApprovalResolution,
} from './ApprovalCard.js'
import { initI18n } from '../../i18n/index.js'

const approval = (overrides: Partial<ApprovalCardData> = {}): ApprovalCardData => ({
  approvalId: 'a_1',
  title: 'Run command',
  command: 'pnpm test -- auth',
  reason: '会在工作区内执行命令，可能运行依赖里带的脚本。',
  // Server order (same as the `approval.requested` example); display order is
  // the mockup's: 拒绝 left, primary right.
  options: ['allow-once', 'allow-always', 'deny'],
  ...overrides,
})

const buttonByName = (name: string): HTMLButtonElement =>
  screen.getByRole('button', { name }) as HTMLButtonElement

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

describe('ApprovalCard', () => {
  it('renders title, command in monospace block and reason', () => {
    render(<ApprovalCard approval={approval()} />)
    expect(screen.getByText('Run command')).toBeTruthy()
    const command = screen.getByText('pnpm test -- auth')
    expect(command.tagName).toBe('PRE')
    expect(screen.getByText('会在工作区内执行命令，可能运行依赖里带的脚本。')).toBeTruthy()
  })

  it.each([
    ['deny', '拒绝'],
    ['allow-once', '仅此一次'],
    ['allow-always', '本项目始终允许'],
  ] as const)('%s fires onResolve exactly once with that decision', (decision, label) => {
    const onResolve = vi.fn()
    const { container } = render(<ApprovalCard approval={approval()} onResolve={onResolve} />)
    const root = container.querySelector('[data-part="approval-card"]')
    expect(root?.getAttribute('data-approval-id')).toBe('a_1')
    expect(root?.getAttribute('data-resolved')).toBe('false')
    fireEvent.click(buttonByName(label))
    expect(onResolve).toHaveBeenCalledTimes(1)
    expect(onResolve).toHaveBeenCalledWith(decision)
  })

  it('renders no button for options the entry does not offer', () => {
    render(<ApprovalCard approval={approval({ options: ['allow-once', 'deny'] })} />)
    expect(buttonByName('拒绝')).toBeTruthy()
    expect(buttonByName('仅此一次')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '本项目始终允许' })).toBeNull()
  })

  it('disables every button while a decision is in flight and swallows re-clicks', () => {
    const onResolve = vi.fn()
    render(<ApprovalCard approval={approval()} onResolve={onResolve} />)
    fireEvent.click(buttonByName('仅此一次'))
    for (const label of ['拒绝', '仅此一次', '本项目始终允许']) {
      expect(buttonByName(label).disabled).toBe(true)
    }
    fireEvent.click(buttonByName('本项目始终允许'))
    expect(onResolve).toHaveBeenCalledTimes(1)
  })

  it.each([
    [{ decision: 'allow-once', by: 'user' }, '已允许', '由你决定'],
    [{ decision: 'deny', by: 'user' }, '已拒绝', '由你决定'],
    [{ decision: 'deny', by: 'timeout' }, '已拒绝', '超时未处理，已按拒绝关闭'],
    [{ decision: 'deny', by: 'cancel' }, '已拒绝', '回合已取消，审批随之关闭'],
    [{ decision: 'allow-once', by: 'hook' }, '已允许', '由钩子处理'],
    [{ decision: 'deny', by: 'hook' }, '已拒绝', '由钩子处理'],
  ] as ReadonlyArray<[ApprovalResolution, string, string]>)(
    'resolved by %j renders the retained %s line',
    (resolution, headline, detail) => {
      const { container } = render(
        <ApprovalCard approval={approval()} resolved={resolution} onResolve={vi.fn()} />,
      )
      expect(container.querySelector('[data-part="approval-card"]')?.getAttribute('data-resolved')).toBe(
        'true',
      )
      expect(screen.getByText(headline)).toBeTruthy()
      expect(screen.getByText(detail)).toBeTruthy()
      expect(screen.queryByRole('button')).toBeNull()
    },
  )

  it('falls back to approval.resolution when the resolved prop is absent', () => {
    render(
      <ApprovalCard
        approval={approval({ resolution: { decision: 'allow-always', by: 'user' } })}
      />,
    )
    expect(screen.getByText('已允许')).toBeTruthy()
    expect(screen.getByText('由你决定')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  // Card U-D (Cherry PermissionRequestComposer frame): 17px radius, 0.5px
  // border, 10px padding, the md shadow — the honey left edge is gone.
  it('carries the Cherry composer frame classes (card U-D)', () => {
    const { container } = render(<ApprovalCard approval={approval()} />)
    const className = (container.querySelector('[data-part="approval-card"]') as HTMLElement)
      .className
    expect(className).toContain('rounded-[17px]')
    expect(className).toContain('border-[0.5px]')
    expect(className).toContain('border-[color:var(--border)]')
    expect(className).toContain('p-2.5')
    expect(className).toContain('shadow-[var(--shadow-md)]')
    expect(className).toContain('bg-[color:var(--bg)]')
    expect(className).not.toContain('border-l-[3px]')
    expect(className).not.toContain('--accent-line')
  })

  // Card U-D (Cherry PermissionRequestComposer): the tool name reads as a
  // muted pill (full radius, --bg-muted, 11px, 2px×8px padding) — no shield
  // header.
  it('renders the tool name in the muted pill header (card U-D)', () => {
    const { container } = render(
      <ApprovalCard approval={approval({ tool: 'run-command', effect: 'execute' })} />,
    )
    const pill = container.querySelector('[data-part="approval-title"]')
    expect(pill?.textContent).toBe('运行命令')
    const className = pill?.className ?? ''
    expect(className).toContain('rounded-full')
    expect(className).toContain('bg-[color:var(--bg-muted)]')
    expect(className).toContain('text-[11px]')
    expect(className).toContain('px-2')
    expect(className).toContain('py-0.5')
    // No shield icon in the header row any more.
    expect(pill?.parentElement?.querySelector('svg')).toBeNull()
  })

  // Card U-D (Cherry PermissionRequestComposer buttons): deny is a neutral
  // outlined button; allow-once stays outlined; allow-always stays filled.
  it('styles deny as the neutral outlined button (card U-D)', () => {
    render(<ApprovalCard approval={approval()} />)
    const deny = buttonByName('拒绝')
    expect(deny.className).toContain('border-[color:var(--border)]')
    expect(deny.className).toContain('text-[color:var(--text)]')
    expect(deny.className).toContain('bg-transparent')
    expect(deny.className).not.toContain('--danger')
    const allowOnce = buttonByName('仅此一次')
    expect(allowOnce.className).toContain('border-[color:var(--border-strong)]')
    expect(allowOnce.className).not.toContain('--accent]')
    const allowAlways = buttonByName('本项目始终允许')
    expect(allowAlways.className).toContain('bg-[color:var(--accent)]')
  })

  // Card U-D (Cherry PermissionRequestComposer key hints): Enter on the
  // primary allow, Esc on deny — as Kbd chips, hidden from the acc name.
  it('renders the Enter/Esc key hints on the primary allow and deny buttons (card U-D)', () => {
    render(<ApprovalCard approval={approval()} />)
    const allowOnce = buttonByName('仅此一次')
    expect(allowOnce.querySelector('kbd')?.textContent).toBe('Enter')
    const deny = buttonByName('拒绝')
    expect(deny.querySelector('kbd')?.textContent).toBe('Esc')
    // The filled primary and the option-less card carry no hint.
    expect(buttonByName('本项目始终允许').querySelector('kbd')).toBeNull()
    // The hints stay out of the accessible names the shell tests click by.
    expect(screen.getByRole('button', { name: '拒绝' })).toBe(deny)
    expect(screen.getByRole('button', { name: '仅此一次' })).toBe(allowOnce)
  })

  it('omits the key hints for decisions the entry does not offer', () => {
    render(<ApprovalCard approval={approval({ options: ['deny', 'allow-always'] })} />)
    expect(screen.queryByRole('button', { name: '仅此一次' })).toBeNull()
    expect(buttonByName('拒绝').querySelector('kbd')?.textContent).toBe('Esc')
    expect(buttonByName('本项目始终允许').querySelector('kbd')).toBeNull()
  })

  // §9.4 browser walkthrough fix 3: the server's title and reason are English
  // developer messages (protocol convention). With `tool`/`effect` on the
  // entry the card localizes both: the title becomes the tool's display name,
  // the reason becomes an effect-level explanation in the user's language,
  // and the raw server text survives only in title attributes for triage.
  it('localizes the title and reason from tool and effect', () => {
    const { container } = render(
      <ApprovalCard
        approval={approval({
          title: 'Run command',
          reason: 'execute/workspace requires approval under read-only',
          tool: 'run-command',
          effect: 'execute',
        })}
      />,
    )
    const title = container.querySelector('[data-part="approval-title"]')
    expect(title?.textContent).toBe('运行命令')
    expect(title?.getAttribute('title')).toBe('Run command')
    const reason = container.querySelector('[data-part="approval-reason"] span')
    expect(reason?.textContent).toBe('执行命令在当前沙箱级别下需要你的批准。')
    expect(reason?.getAttribute('title')).toBe('execute/workspace requires approval under read-only')
    expect(screen.queryByText('Run command')).toBeNull()
    expect(screen.queryByText(/requires approval/)).toBeNull()
  })

  it.each([
    ['read', '读取文件', '读取工作区内容在当前沙箱级别下需要你的批准。'],
    ['write', '写入文件', '写入工作区内容在当前沙箱级别下需要你的批准。'],
    ['network', '网页搜索', '发起网络请求在当前沙箱级别下需要你的批准。'],
  ] as const)('localizes %s approvals through the tool/effect pair', (effect, title, reason) => {
    const tool = effect === 'network' ? 'search-web' : `${effect}-file`
    const { container } = render(
      <ApprovalCard
        approval={approval({
          title: effect,
          reason: `${effect} requires approval`,
          tool,
          effect,
        })}
      />,
    )
    expect(container.querySelector('[data-part="approval-title"]')?.textContent).toBe(title)
    expect(container.querySelector('[data-part="approval-reason"] span')?.textContent).toBe(reason)
  })

  it('falls back to the raw tool name for tools outside the built-in table', () => {
    const { container } = render(
      <ApprovalCard
        approval={approval({ title: 'mcp__srv__act', reason: 'needs approval', tool: 'mcp__srv__act', effect: 'execute' })}
      />,
    )
    expect(container.querySelector('[data-part="approval-title"]')?.textContent).toBe('mcp__srv__act')
    // The reason still localizes by effect.
    expect(container.querySelector('[data-part="approval-reason"] span')?.textContent).toBe(
      '执行命令在当前沙箱级别下需要你的批准。',
    )
  })

  // specs/web/SPEC.md R12 (card W2): an exit-plan-mode approval is the plan
  // card — fixed 批准计划 title, the plan text in a readable pre-wrap block
  // above the decision buttons, decisions through the normal flow.
  it('renders an exit-plan-mode approval as the plan card (specs/web R12)', () => {
    const { container } = render(
      <ApprovalCard
        approval={approval({
          title: 'Present plan for approval',
          reason: 'write/outside requires approval under plan',
          tool: 'exit-plan-mode',
          effect: 'write',
          command: undefined,
          toolInput: { plan: '1. 先读规格\n2. 再写测试' },
        })}
      />,
    )
    const title = container.querySelector('[data-part="approval-title"]')
    expect(title?.textContent).toBe('批准计划')
    const plan = container.querySelector('[data-part="approval-plan"]')
    expect(plan?.tagName).toBe('PRE')
    expect(plan?.textContent).toBe('1. 先读规格\n2. 再写测试')
    // The plan block sits above the action row in the DOM.
    const actions = container.querySelector('[data-part="approval-actions"]')
    expect(actions?.previousElementSibling?.getAttribute('data-part')).toBe('approval-plan')
  })

  it('still resolves an exit-plan-mode approval through the normal flow', () => {
    const onResolve = vi.fn()
    const { container } = render(
      <ApprovalCard
        approval={approval({
          tool: 'exit-plan-mode',
          effect: 'write',
          command: undefined,
          toolInput: { plan: '1. 先读规格' },
        })}
        onResolve={onResolve}
      />,
    )
    expect(screen.getByText('1. 先读规格')).toBeTruthy()
    fireEvent.click(buttonByName('仅此一次'))
    expect(onResolve).toHaveBeenCalledTimes(1)
    expect(onResolve).toHaveBeenCalledWith('allow-once')
    expect(container.querySelector('[data-part="approval-card"]')?.getAttribute('data-approval-id')).toBe('a_1')
  })

  it('renders no plan block for ordinary tool approvals', () => {
    const { container } = render(<ApprovalCard approval={approval({ tool: 'run-command', effect: 'execute' })} />)
    expect(container.querySelector('[data-part="approval-plan"]')).toBeNull()
    expect(container.querySelector('[data-part="approval-title"]')?.textContent).toBe('运行命令')
  })
})
