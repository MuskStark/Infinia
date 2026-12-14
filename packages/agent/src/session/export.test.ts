import { describe, expect, it } from 'vitest'

import type { Event } from '@infinia/v2-protocol'

import { fold } from './fold.js'
import { exportMarkdown } from './export.js'
import type { SessionMarkdownMeta } from './export.js'

/**
 * Export tests (S-15 R19, card 核心补全 item 6): the document mirrors the
 * frontend `buildSessionMarkdown.ts` skeleton — `# title`, the meta line,
 * User / Assistant sections, merged Activity runs with one list item per
 * call, `<details>`-collapsed reasoning, decision labels, question
 * checkboxes — and ends with a single trailing newline.
 */

const T = (n: number): string => new Date(Date.UTC(2026, 11, 3, 8, 0, n)).toISOString()

function log(): Event[] {
  return [
    { seq: 1, ts: T(0), sessionId: 's_1', turnId: null, type: 'session.created', payload: { sessionId: 's_1' } },
    {
      seq: 2,
      ts: T(1),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.started',
      payload: { turnId: 't_1', input: { text: '总结这份文档' } },
    },
    { seq: 3, ts: T(2), sessionId: 's_1', turnId: 't_1', type: 'message.started', payload: { messageId: 'm_1', part: 'reasoning' } },
    { seq: 4, ts: T(3), sessionId: 's_1', turnId: 't_1', type: 'message.delta', payload: { messageId: 'm_1', part: 'reasoning', text: '先看目录' } },
    { seq: 5, ts: T(4), sessionId: 's_1', turnId: 't_1', type: 'message.completed', payload: { messageId: 'm_1', part: 'reasoning', durationMs: 100 } },
    { seq: 6, ts: T(5), sessionId: 's_1', turnId: 't_1', type: 'message.started', payload: { messageId: 'm_2', part: 'text' } },
    { seq: 7, ts: T(6), sessionId: 's_1', turnId: 't_1', type: 'message.delta', payload: { messageId: 'm_2', part: 'text', text: '共三段。' } },
    { seq: 8, ts: T(7), sessionId: 's_1', turnId: 't_1', type: 'message.completed', payload: { messageId: 'm_2', part: 'text', durationMs: 120 } },
    {
      seq: 9,
      ts: T(8),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'tool.call.created',
      payload: { callId: 'c_1', tool: 'read-file', effect: 'read', target: 'src/a.ts', input: { path: 'src/a.ts' } },
    },
    {
      seq: 10,
      ts: T(9),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'tool.call.completed',
      payload: { callId: 'c_1', tool: 'read-file', effect: 'read', target: 'src/a.ts', durationMs: 40, summary: 'read src/a.ts', output: {} },
    },
    {
      seq: 11,
      ts: T(10),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'tool.call.created',
      payload: { callId: 'c_2', tool: 'run-command', effect: 'execute', target: 'yarn test', input: {} },
    },
    {
      seq: 12,
      ts: T(11),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'tool.call.failed',
      payload: {
        callId: 'c_2',
        tool: 'run-command',
        effect: 'execute',
        target: 'yarn test',
        durationMs: 5,
        error: { code: 'PERMISSION_DENIED', message: 'denied' },
      },
    },
    { seq: 13, ts: T(12), sessionId: 's_1', turnId: 't_1', type: 'turn.completed', payload: { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 5 }, durationMs: 500 } },
    {
      seq: 14,
      ts: T(13),
      sessionId: 's_1',
      turnId: 't_2',
      type: 'approval.requested',
      payload: { approvalId: 'a_1', callId: 'c_3', title: 'Run command', command: 'npm test', reason: 'execute/workspace requires approval', options: ['allow-once', 'allow-always', 'deny'] },
    },
    { seq: 15, ts: T(14), sessionId: 's_1', turnId: 't_2', type: 'approval.resolved', payload: { approvalId: 'a_1', decision: 'deny', by: 'user' } },
    {
      seq: 16,
      ts: T(15),
      sessionId: 's_1',
      turnId: 't_2',
      type: 'question.asked',
      payload: {
        id: 'q_1',
        sessionId: 's_1',
        turnId: 't_2',
        text: '继续吗？',
        choices: [
          { id: 'c_1', label: '继续' },
          { id: 'c_2', label: '停下' },
        ],
        cardinality: 'single',
        allowFreeText: true,
      },
    },
    { seq: 17, ts: T(16), sessionId: 's_1', turnId: 't_2', type: 'question.answered', payload: { questionId: 'q_1', answer: { choiceIds: ['c_1'], text: '请继续' } } },
  ]
}

const meta: SessionMarkdownMeta = { title: '周报', sessionId: 's_1', generatedAt: '2026-12-03T09:00:00.000Z' }

describe('exportMarkdown', () => {
  it('renders the frontend document skeleton from the folded state', () => {
    const document = exportMarkdown(fold(log()), meta)

    expect(document).toBe(
      [
        '# 周报',
        '',
        'Exported 2026-12-03T09:00:00.000Z · session s_1',
        '',
        '## User',
        '',
        '总结这份文档',
        '',
        '## Assistant',
        '',
        '<details>',
        '<summary>Reasoning</summary>',
        '',
        '> 先看目录',
        '',
        '</details>',
        '',
        '共三段。',
        '',
        '## Activity',
        '',
        '- `read-file` src/a.ts · completed',
        '',
        '- `run-command` yarn test · failed — denied',
        '',
        '## Approvals',
        '',
        '- **Run command** — execute/workspace requires approval · Deny',
        '',
        '## Questions',
        '',
        '**继续吗？**',
        '',
        '- [x] 继续',
        '- [ ] 停下',
        '',
        'Answer: 继续',
        'Notes: 请继续',
      ].join('\n') + '\n',
    )
  })

  it('keeps unresolved approvals and unanswered questions pending', () => {
    const frames = log().filter(
      (frame) => frame.type !== 'approval.resolved' && frame.type !== 'question.answered',
    )
    const document = exportMarkdown(fold(frames), meta)
    expect(document).toContain('- **Run command** — execute/workspace requires approval · pending')
    expect(document).toContain('Answer: unanswered')
  })

  it('renders an empty session as header only', () => {
    const frames: Event[] = [
      { seq: 1, ts: T(0), sessionId: 's_2', turnId: null, type: 'session.created', payload: { sessionId: 's_2' } },
    ]
    const document = exportMarkdown(fold(frames), { title: '空', sessionId: 's_2', generatedAt: meta.generatedAt })
    expect(document).toBe('# 空\n\nExported 2026-12-03T09:00:00.000Z · session s_2\n')
  })
})
