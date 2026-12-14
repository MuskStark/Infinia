/*
 * buildSessionMarkdown acceptance (card F2.14): a fixture holding all six
 * content classes — user message (+attachment), assistant reply, reasoning
 * block, activity step with status, approval decision and a question with
 * its answer — exports with every timeline entry's text present, and an
 * empty view exports the header only.
 */
import { initialView, type SessionView } from '@infinia/v2-client'
import { beforeAll, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { buildSessionMarkdown, exportFilename, type SessionMarkdownMeta } from './buildSessionMarkdown.js'

beforeAll(async () => {
  await initI18n()
})

const META: SessionMarkdownMeta = {
  title: '重构登录页',
  sessionId: 's_9',
  generatedAt: '2026-06-01T08:00:00.000Z',
}

/** One fixture entry per content class, folded shape from the client. */
const FULL_VIEW: SessionView = {
  ...initialView,
  timeline: [
    { kind: 'user-message', turnId: 't_1', text: '帮我把登录页拆成组件', attachments: ['src/Login.tsx'] },
    { kind: 'message', messageId: 'm_1', partIds: ['m_1:reasoning', 'm_1:text'] },
    { kind: 'activity', callId: 'c_1' },
    { kind: 'approval', approvalId: 'a_1' },
    { kind: 'question', questionId: 'q_1' },
  ],
  parts: [
    { messageId: 'm_1', part: 'reasoning', text: '先读现有登录页结构，再拆分表单与按钮。', done: true },
    { messageId: 'm_1', part: 'text', text: '我已把登录页拆成 LoginForm 与 SubmitButton 两个组件。', done: true },
  ],
  activity: [
    { callId: 'c_1', tool: 'read_file', effect: 'read', target: 'src/Login.tsx', status: 'completed', durationMs: 120 },
  ],
  approvals: [
    {
      approvalId: 'a_1',
      callId: 'c_1',
      title: '读取文件',
      reason: '需要读取 src/Login.tsx',
      options: ['allow-once', 'deny'],
      resolution: { decision: 'allow-once', by: 'user' },
    },
  ],
  questions: {
    q_1: {
      questionId: 'q_1',
      text: '旧组件怎么处理？',
      choices: [
        { id: 'keep', label: '保留' },
        { id: 'remove', label: '删除' },
      ],
      cardinality: 'single',
      allowFreeText: true,
      answer: { choiceIds: ['remove'], text: '旧的已在别处备份' },
    },
  },
}

describe('buildSessionMarkdown', () => {
  it('exports every timeline entry of a six-class view', () => {
    const markdown = buildSessionMarkdown(FULL_VIEW, META)
    // Header carries the title and the session identity.
    expect(markdown).toContain('# 重构登录页')
    expect(markdown).toContain('会话 s_9')
    // User message and its attachment.
    expect(markdown).toContain('帮我把登录页拆成组件')
    expect(markdown).toContain('**附件**: `src/Login.tsx`')
    // Assistant reply plus the reasoning block, collapsed with a summary.
    expect(markdown).toContain('我已把登录页拆成 LoginForm 与 SubmitButton 两个组件。')
    expect(markdown).toContain('<details>')
    expect(markdown).toContain('<summary>思考过程</summary>')
    expect(markdown).toContain('先读现有登录页结构，再拆分表单与按钮。')
    // Activity step with its status.
    expect(markdown).toContain('`read_file` src/Login.tsx · 已完成')
    // Approval decision (allow-once, resolved by the user).
    expect(markdown).toContain('**读取文件** — 需要读取 src/Login.tsx · 仅此一次')
    // Question with choices, the picked one checked, and the free text.
    expect(markdown).toContain('旧组件怎么处理？')
    expect(markdown).toContain('- [x] 删除')
    expect(markdown).toContain('- [ ] 保留')
    expect(markdown).toContain('回答: 删除')
    expect(markdown).toContain('补充说明: 旧的已在别处备份')
  })

  it('renders order-preserving sections for every timeline entry', () => {
    const markdown = buildSessionMarkdown(FULL_VIEW, META)
    const positions = [
      markdown.indexOf('帮我把登录页拆成组件'),
      markdown.indexOf('两个组件'),
      markdown.indexOf('`read_file`'),
      markdown.indexOf('读取文件'),
      markdown.indexOf('旧组件怎么处理？'),
    ]
    for (const position of positions) expect(position).toBeGreaterThanOrEqual(0)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  })

  it('marks an unresolved approval and an unanswered question as pending', () => {
    const view: SessionView = {
      ...initialView,
      timeline: [
        { kind: 'approval', approvalId: 'a_1' },
        { kind: 'question', questionId: 'q_1' },
      ],
      approvals: [
        { approvalId: 'a_1', callId: 'c_1', title: '运行命令', reason: '需要执行 rm -rf dist', options: ['deny'] },
      ],
      questions: {
        q_1: {
          questionId: 'q_1',
          text: '继续吗？',
          choices: [{ id: 'yes', label: '继续' }],
          cardinality: 'single',
          allowFreeText: false,
        },
      },
    }
    const markdown = buildSessionMarkdown(view, META)
    expect(markdown).toContain('待处理')
    expect(markdown).toContain('回答: 未回答')
  })

  it('exports only the header for an empty view', () => {
    const markdown = buildSessionMarkdown(initialView, META)
    expect(markdown).toContain('# 重构登录页')
    expect(markdown).not.toContain('## ')
    expect(markdown).not.toContain('<details>')
  })

  it('builds a filename from the title, falling back to the session id', () => {
    expect(exportFilename('重构 登录页?', 's_9')).toBe('重构-登录页.md')
    expect(exportFilename('   ', 's_9')).toBe('s_9.md')
  })
})
