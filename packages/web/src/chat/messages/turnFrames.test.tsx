// One assistant frame per turn (Cherry Studio message model) acceptance:
// the recorded m_1/m_2 reply — the server gives the text part and the
// reasoning part of ONE model reply different message ids — must render a
// single header; a multi-step turn keeps one header per content segment
// with the tool card between and the answered question/approval records as
// siblings inside the frame (card U-F: their PENDING state mounts in the
// composer slot, so only the resolved records land here); the LAST segment
// carries the turn state (等待你的回答 while a question is unanswered, the
// approval phrase outranking it, the settled group duration otherwise).
// Folds through the client reducer via the shared feed harness.
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  approvalRequested,
  createFeed,
  groupQuestionAsked,
  messageCompleted,
  messageDelta,
  messageStarted,
  questionAnswered,
  questionAsked,
  questionSkipped,
  toolCreated,
  turnCompleted,
  turnStartedWithInput,
} from './harness.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
})

beforeEach(() => {
  vi.useRealTimers()
})

describe('one assistant frame per turn (Cherry message model)', () => {
  it('the recorded m_1/m_2 reply — text and reasoning under different message ids — renders ONE header', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '把登录页的暗色对比度修一下'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '这是文本回答'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 2000 }),
    )
    // The reasoning part of the SAME reply arrives under a new message id.
    feed.feed(
      messageStarted('t_1', 'm_2', 'reasoning'),
      messageDelta('t_1', 'm_2', 'reasoning', '这是思考过程。'),
    )
    expect(feed.container().querySelectorAll('[data-part="assistant-frame"]')).toHaveLength(1)
    expect(feed.container().querySelectorAll('[data-part="assistant-message"]')).toHaveLength(1)
    // Live mid-turn: the single header streams the reasoning phrase.
    expect(screen.getByText('正在思考…')).toBeTruthy()

    feed.feed(messageCompleted('t_1', 'm_2', 'reasoning', { durationMs: 3000 }), turnCompleted('t_1'))
    const container = feed.container()
    expect(container.querySelectorAll('[data-part="assistant-message"]')).toHaveLength(1)
    const frame = container.querySelector('[data-part="assistant-frame"]')
    expect(frame?.getAttribute('data-turn-id')).toBe('t_1')
    // Body order (specs/web R39 〔2026-12-04 补〕): chronological — the text
    // part arrived first (m_1 before m_2), so it renders first and the
    // reasoning toggle follows it, instead of the old reasoning-first
    // hoisting.
    const reasoningRow = frame?.querySelector('[data-part="reasoning"]')
    if (reasoningRow === null || reasoningRow === undefined) throw new Error('reasoning row missing')
    const textNode = screen.getByText('这是文本回答')
    expect(textNode.compareDocumentPosition(reasoningRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Collapsed reasoning shows the settled first-sentence preview.
    expect(container.querySelector('[data-part="reasoning-preview"]')?.textContent).toBe('这是思考过程。')
    // The settled meta line shows the turn's folded token usage with its
    // speed over the group duration (2s text + 3s reasoning, 20 tokens →
    // 4 Token/秒) — card U-C, Cherry MessageTokens; no stamp and no 用时 term.
    // Card V-C: the settled readout is the hover-card trigger, so the token
    // value rides the inner `-value` span.
    expect(screen.getByText('20 Tokens', { selector: '[data-part="assistant-meta-tokens-value"]' })).toBeTruthy()
    expect(screen.getByText('4 Token/秒', { selector: '[data-part="assistant-meta-speed"]' })).toBeTruthy()
    expect(container.querySelector('[data-part="assistant-meta-timestamp"]')).toBeNull()
    expect(container.querySelector('[data-part="assistant-meta-duration"]')).toBeNull()
    expect(container.querySelectorAll('[data-part="assistant-status"]')).toHaveLength(1)
  })

  it('a multi-step turn renders two content segments with the tool card between and the answered question inside the frame (one header per frame, specs/web R39)', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '接着修暗色对比度'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '先看一下现状。'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 1000 }),
      toolCreated('call_1'),
      messageStarted('t_1', 'm_2', 'text'),
      messageDelta('t_1', 'm_2', 'text', '定位到了。'),
      messageCompleted('t_1', 'm_2', 'text', { durationMs: 2000 }),
      questionAsked('q_1'),
    )
    const container = feed.container()
    expect(container.querySelectorAll('[data-part="assistant-frame"]')).toHaveLength(1)
    const frame = container.querySelector('[data-part="assistant-frame"]')
    expect(frame?.getAttribute('data-turn-id')).toBe('t_1')
    // R39: one header for the whole frame; the two message runs are bare
    // content segments (`assistant-message`) under it.
    const headers = container.querySelectorAll('[data-part="assistant-header"]')
    expect(headers).toHaveLength(1)
    const segments = container.querySelectorAll('[data-part="assistant-message"]')
    expect(segments).toHaveLength(2)
    expect(container.querySelectorAll('[data-part="activity-card"]')).toHaveLength(1)
    // Card U-F: the PENDING question renders no card here — it collects its
    // answer in the composer slot; only the waiting status stays on the frame.
    expect(container.querySelector('[data-part="question-card"]')).toBeNull()
    // Live + unanswered question: only the LAST segment shows 等待你的回答.
    expect(screen.getByText('等待你的回答')).toBeTruthy()
    expect(container.querySelectorAll('[data-part="assistant-status"]')).toHaveLength(1)
    expect(screen.queryByText(/处理完成/)).toBeNull()

    // Answered: the record appears at its timeline position inside the frame.
    feed.feed(questionAnswered('q_1', 'c_test'))
    const questionCard = container.querySelector('[data-part="question-card"]')
    expect(questionCard?.getAttribute('data-question-id')).toBe('q_1')
    expect(questionCard?.getAttribute('data-answered')).toBe('true')
    expect(questionCard?.closest('[data-part="assistant-frame"]')).toBe(frame)
    // Order inside the frame: segment → ledger → segment → question card.
    const ledger = container.querySelector('[data-part="activity-card"]')
    const order = [segments[0], ledger, segments[1], questionCard].map((node) => {
      if (node === null || node === undefined) throw new Error('a frame row is missing')
      return node
    })
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(screen.queryByText('等待你的回答')).toBeNull()
  })

  it('after the question is answered and the turn ends the last segment settles with the group duration', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '接着修暗色对比度'),
      messageStarted('t_1', 'm_1', 'text'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 1000 }),
      toolCreated('call_1'),
      messageStarted('t_1', 'm_2', 'text'),
      messageCompleted('t_1', 'm_2', 'text', { durationMs: 2000 }),
      questionAsked('q_1'),
    )
    expect(screen.getByText('等待你的回答')).toBeTruthy()

    feed.feed(questionAnswered('q_1', 'c_test'), turnCompleted('t_1'))
    expect(screen.queryByText('等待你的回答')).toBeNull()
    // Settled over the whole group (1s + 2s) — the meta line carries no
    // duration term since card U-C; the harness turn carries its 20 output
    // tokens (20 over 3s → `6.7 Token/秒`).
    expect(feed.container().querySelector('[data-part="assistant-meta-duration"]')).toBeNull()
    expect(feed.container().querySelector('[data-part="assistant-meta-tokens-value"]')?.textContent).toBe('20 Tokens')
    expect(feed.container().querySelector('[data-part="assistant-meta-speed"]')?.textContent).toBe('6.7 Token/秒')
  })

  it('an unresolved approval outranks the unanswered question on the status line', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '接着修暗色对比度'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '先看一下现状。'),
      messageCompleted('t_1', 'm_1', 'text'),
      questionAsked('q_1'),
      toolCreated('call_1'),
      approvalRequested('ap_1', 'call_1'),
    )
    expect(screen.getByText('等待你的批准')).toBeTruthy()
    expect(screen.queryByText('等待你的回答')).toBeNull()
  })

  // E8b (specs/web R6/R7 〔2026-12-04 补 · card C34〕): a batch card settles
  // when every member is answered or SKIPPED — the skipped close frame alone
  // clears 等待你的回答, no turn end needed.
  it('a skipped close frame settles the group: the waiting status clears without turn end', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '两个问题'),
      messageStarted('t_1', 'm_1', 'text'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 1000 }),
      groupQuestionAsked('q_1', 'call_1', 1, 2),
      groupQuestionAsked('q_2', 'call_1', 2, 2),
    )
    expect(screen.getByText('等待你的回答')).toBeTruthy()

    feed.feed(questionAnswered('q_1', 'q_1_a'))
    // The answered member alone is not enough — q_2 is still open.
    expect(screen.getByText('等待你的回答')).toBeTruthy()

    feed.feed(questionSkipped('q_2'))
    expect(screen.queryByText('等待你的回答')).toBeNull()
    const card = feed.container().querySelector('[data-part="question-group-card"]')
    expect(card?.getAttribute('data-answered')).toBe('true')
    expect(feed.container().querySelector('[data-part="question-group-completed"]')).not.toBeNull()
    // The skipped member's row reads 已跳过.
    expect(screen.getByText('已跳过')).toBeTruthy()
  })
})

// E60–E62 (specs/web R39 〔2026-12-04 补〕): the turn frame carries exactly
// ONE assistant header (avatar + name + model) at its top and exactly ONE
// status line at its end — every later text/reasoning segment renders as a
// bare body under that header, never a second "Infinia · model" line.
describe('one assistant header per turn frame (specs/web R39)', () => {
  it('a reasoning + text + 2 tools + text turn renders ONE avatar/name and ONE status at the frame end (E60)', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '把 notes.txt 里的 world 改掉'),
      messageStarted('t_1', 'm_1', 'reasoning'),
      messageDelta('t_1', 'm_1', 'reasoning', '先想想从哪里下手。'),
      messageCompleted('t_1', 'm_1', 'reasoning', { durationMs: 1000 }),
      messageStarted('t_1', 'm_2', 'text'),
      messageDelta('t_1', 'm_2', 'text', '开始读取文件。'),
      messageCompleted('t_1', 'm_2', 'text', { durationMs: 1000 }),
      toolCreated('call_1'),
      toolCreated('call_2'),
      messageStarted('t_1', 'm_3', 'text'),
      messageDelta('t_1', 'm_3', 'text', '改完了，已确认。'),
      messageCompleted('t_1', 'm_3', 'text', { durationMs: 1000 }),
      turnCompleted('t_1'),
    )
    const container = feed.container()
    // One frame, and inside it exactly one avatar + one assistant name node.
    expect(container.querySelectorAll('[data-part="assistant-frame"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-part="assistant-avatar"]')).toHaveLength(1)
    expect(screen.getAllByText('Infinia')).toHaveLength(1)
    expect(container.querySelectorAll('[data-part="assistant-header"]')).toHaveLength(1)
    // The status line appears once, as the LAST row of the frame.
    const statusNodes = container.querySelectorAll('[data-part="assistant-status"]')
    expect(statusNodes).toHaveLength(1)
    const status = statusNodes[0]
    if (status === null || status === undefined) throw new Error('status row missing')
    const frame = container.querySelector('[data-part="assistant-frame"]')
    if (frame === null) throw new Error('frame missing')
    // Card U-C: 20 tokens over the 3s group → `6.7 Token/秒`, no duration term.
    expect(status.querySelector('[data-part="assistant-meta-speed"]')?.textContent).toBe('6.7 Token/秒')
    expect(status.querySelector('[data-part="assistant-meta-tokens-value"]')?.textContent).toBe('20 Tokens')
    for (const node of Array.from(frame.children)) {
      if (node !== status) {
        expect(node.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
    }
    // Chronological order inside the frame: reasoning → first text → ledger →
    // closing text → status.
    const reasoning = frame.querySelector('[data-part="reasoning"]')
    if (reasoning === null) throw new Error('reasoning row missing')
    const ledger = frame.querySelector('[data-part="activity-card"]')
    if (ledger === null) throw new Error('ledger missing')
    const firstText = screen.getByText('开始读取文件。')
    const lastText = screen.getByText('改完了，已确认。')
    const order = [reasoning, firstText, ledger, lastText, status]
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    // Two turns → two frames: the next user turn with its own assistant
    // rows starts a new frame (an empty new group renders no frame yet).
    feed.feed(
      turnStartedWithInput('t_2', '再改一处'),
      messageStarted('t_2', 'm_4', 'text'),
      messageDelta('t_2', 'm_4', 'text', '好。'),
    )
    expect(container.querySelectorAll('[data-part="assistant-frame"]')).toHaveLength(2)
  })

  it('several reasoning blocks inside one turn each stay before their following text, with no second header (E61)', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '解释这段代码'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '先说结论。'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 500 }),
      messageStarted('t_1', 'm_2', 'reasoning'),
      messageDelta('t_1', 'm_2', 'reasoning', '再核对一遍调用顺序。'),
      messageCompleted('t_1', 'm_2', 'reasoning', { durationMs: 800 }),
      messageStarted('t_1', 'm_3', 'text'),
      messageDelta('t_1', 'm_3', 'text', '补充细节。'),
      messageCompleted('t_1', 'm_3', 'text', { durationMs: 500 }),
      messageStarted('t_1', 'm_4', 'reasoning'),
      messageDelta('t_1', 'm_4', 'reasoning', '最后检查边界。'),
      messageCompleted('t_1', 'm_4', 'reasoning', { durationMs: 700 }),
      messageStarted('t_1', 'm_5', 'text'),
      messageDelta('t_1', 'm_5', 'text', '收尾。'),
      messageCompleted('t_1', 'm_5', 'text', { durationMs: 500 }),
      turnCompleted('t_1'),
    )
    const container = feed.container()
    expect(container.querySelectorAll('[data-part="assistant-frame"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-part="assistant-header"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-part="assistant-avatar"]')).toHaveLength(1)
    expect(screen.getAllByText('Infinia')).toHaveLength(1)
    // Each reasoning row sits before the text that follows it (m_2 before
    // the 补充细节 text, m_4 before the closing 收尾 text).
    const frame = container.querySelector('[data-part="assistant-frame"]')
    if (frame === null) throw new Error('frame missing')
    const reasoningRows = Array.from(frame.querySelectorAll('[data-part="reasoning"]'))
    expect(reasoningRows).toHaveLength(2)
    const firstReasoning = reasoningRows[0]
    const secondReasoning = reasoningRows[1]
    if (firstReasoning === undefined || secondReasoning === undefined) {
      throw new Error('reasoning rows missing')
    }
    const midText = screen.getByText('补充细节。')
    const closingText = screen.getByText('收尾。')
    expect(firstReasoning.compareDocumentPosition(midText) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(secondReasoning.compareDocumentPosition(closingText) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // One meta line at the frame end, over the whole turn (0.5+0.8+0.5+0.7+0.5
    // = 3s) — card U-C: 20 tokens over 3s → `6.7 Token/秒`, no duration term.
    const statusNodes = container.querySelectorAll('[data-part="assistant-status"]')
    expect(statusNodes).toHaveLength(1)
    expect(statusNodes[0]?.querySelector('[data-part="assistant-meta-speed"]')?.textContent).toBe('6.7 Token/秒')
  })

  it('a steer user message inside a turn starts a new frame after it (E62)', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '先跑一下测试'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '正在跑。'),
      // The user steers mid-turn: a new user message (new turn) folds in.
      turnStartedWithInput('t_2', '改成只跑登录用例'),
      messageStarted('t_2', 'm_2', 'text'),
      messageDelta('t_2', 'm_2', 'text', '好的，只跑登录用例。'),
    )
    const container = feed.container()
    const frames = container.querySelectorAll('[data-part="assistant-frame"]')
    expect(frames).toHaveLength(2)
    // One header per frame: two frames → two headers.
    expect(container.querySelectorAll('[data-part="assistant-header"]')).toHaveLength(2)
    expect(container.querySelectorAll('[data-part="assistant-avatar"]')).toHaveLength(2)
    expect(frames[0]?.getAttribute('data-turn-id')).toBe('t_1')
    expect(frames[1]?.getAttribute('data-turn-id')).toBe('t_2')
    // The steer message sits between the two frames.
    const steer = screen.getByText('改成只跑登录用例')
    if (frames[0] === null || frames[0] === undefined || frames[1] === null || frames[1] === undefined) {
      throw new Error('frames missing')
    }
    expect(frames[0].compareDocumentPosition(steer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(steer.compareDocumentPosition(frames[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

/*
 * Card V-C (specs/web R156 · E279, audit 1.3): a settled frame whose usage
 * carries the vendor breakdown exposes the hover-card trigger on the meta
 * line — the details card itself is pinned at the AssistantMeta level. The
 * protocol `UsageSchema` optional breakdowns flow through the client view's
 * `turnUsage` (the widened type compiles into this assertion).
 */
describe('settled token details trigger through the list (card V-C)', () => {
  it('the settled E279 frame renders the trigger button with value and speed', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_9', '数一数'),
      messageStarted('t_9', 'm_9', 'text'),
      messageDelta('t_9', 'm_9', 'text', '回答正文。'),
      messageCompleted('t_9', 'm_9', 'text', { durationMs: 4000 }),
      {
        seq: 9001,
        ts: '2026-12-01T08:00:04.000Z',
        sessionId: 's_test',
        turnId: 't_9',
        type: 'turn.completed',
        payload: { turnId: 't_9', usage: { inputTokens: 120, outputTokens: 80, cachedInputTokens: 30 } },
      },
    )
    const trigger = feed.container().querySelector('[data-part="assistant-meta-tokens"]')
    // The settled readout is the trigger button (E279: 「80 Tokens · 20
    // Token/秒」 opens the 448px details card on hover/focus).
    expect(trigger?.tagName).toBe('BUTTON')
    expect(feed.container().querySelector('[data-part="assistant-meta-tokens-value"]')?.textContent).toBe('80 Tokens')
    expect(feed.container().querySelector('[data-part="assistant-meta-speed"]')?.textContent).toBe('20 Token/秒')
  })
})

// Audit 7.4/7.5 (card V-C; Cherry en-us.json:848 + :1560): the two en copy
// swaps — zh values already match, only the en bundle changes, values only.
describe('en copy swaps (card V-C)', () => {
  it('the disclaimer and the settled reasoning title read the Cherry en strings', async () => {
    const en = (await import('../../i18n/locales/en.js')).default
    expect(en['app.chat.composer.disclaimer']).toBe('AI-generated content, for reference only.')
    expect(en['app.chat.reasoning.title']).toBe('Deep reasoning')
    expect(en['app.chat.reasoning.thought']).toBe('Deep reasoning (took {{seconds}}s)')
    const zh = (await import('../../i18n/locales/zh.js')).default
    expect(zh['app.chat.composer.disclaimer']).toBe('内容由 AI 生成，仅供参考')
    expect(zh['app.chat.reasoning.title']).toBe('已深度思考')
    expect(zh['app.chat.reasoning.thought']).toBe('已深度思考（用时 {{seconds}} 秒）')
  })
})
