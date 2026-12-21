// Card U-C (Cherry alignment) anatomy acceptance, driven through the shared
// feed harness: the shared message rhythm (`pt-2.5 pb-0` per row, the first
// message flush at the list top — Cherry MessageFrame.tsx:308), the 4px
// segment stacking column (`gap-1`, Cherry MessagePartsRenderer.tsx:2273)
// with margin-less reasoning blocks and the 28px thinking trigger row
// (Cherry ThinkingEffect.tsx:18,27), the 12px borderless model pill
// (Cherry MessageHeader.tsx:241-248) and the 1.65 body line height
// (Cherry markdown.css:6).
import { cleanup } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  createFeed,
  messageCompleted,
  messageDelta,
  messageStarted,
  toolCreated,
  turnCompleted,
  turnStarted,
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

describe('message rhythm (card U-C, Cherry MessageFrame pt-2.5 pb-0)', () => {
  it('every message row carries the 10px top padding and no bottom margin; the first stays flush', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '第一问'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '第一答。'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 1000 }),
      turnCompleted('t_1'),
    )
    const first = feed.container().querySelector('[data-part="user-message"]')
    if (first === null) throw new Error('first user message missing')
    // Flush at the top: the transcript's first row skips the rhythm padding.
    expect(first.className).not.toContain('pt-2.5')
    // The per-role margins are gone.
    expect(first.className).not.toContain('mt-[18px]')
    expect(first.className).not.toContain('mb-[22px]')

    feed.feed(
      turnStartedWithInput('t_2', '第二问'),
      messageStarted('t_2', 'm_2', 'text'),
      messageDelta('t_2', 'm_2', 'text', '第二答。'),
      messageCompleted('t_2', 'm_2', 'text', { durationMs: 1000 }),
      turnCompleted('t_2'),
    )
    const messages = feed.container().querySelectorAll('[data-part="user-message"]')
    expect(messages).toHaveLength(2)
    const second = messages[1]!
    expect(second.className).toContain('pt-2.5')
    expect(second.className).not.toContain('mt-[18px]')
    expect(second.className).not.toContain('mb-[22px]')
    const frame = feed.container().querySelector('[data-part="assistant-frame"]')
    if (frame === null) throw new Error('assistant frame missing')
    expect(frame.className).toContain('pt-2.5')
    expect(frame.className).not.toContain('mt-1.5')
    expect(frame.className).not.toContain('mb-[26px]')
  })
})

describe('content segment stacking (card U-C, Cherry MessagePartsRenderer gap-1)', () => {
  it('stacks the frame rows in a 4px flex column; segments and reasoning blocks carry no own margins', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '先看再改'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '先看一下现状。'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 1000 }),
      toolCreated('call_1'),
      messageStarted('t_1', 'm_2', 'text'),
      messageDelta('t_1', 'm_2', 'text', '定位到了。'),
      messageCompleted('t_1', 'm_2', 'text', { durationMs: 1000 }),
      turnCompleted('t_1'),
    )
    const container = feed.container()
    const segments = container.querySelectorAll('[data-part="assistant-message"]')
    expect(segments).toHaveLength(2)
    // Both segments share one 4px-apart rows column.
    const rowsColumn = segments[0]!.parentElement
    expect(rowsColumn).toBe(segments[1]!.parentElement)
    expect(rowsColumn?.className).toContain('flex flex-col')
    expect(rowsColumn?.className).toContain('gap-1')
    // The old per-segment bottom margin is gone.
    expect(segments[0]!.className).not.toContain('mb-4')
  })

  it('the reasoning block adds no margins; its trigger row is the 28px rounded bar with hover chevron', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '想一想再答'),
      messageStarted('t_1', 'm_1', 'reasoning'),
      messageDelta('t_1', 'm_1', 'reasoning', '先想想。'),
      messageCompleted('t_1', 'm_1', 'reasoning', { durationMs: 1000 }),
      turnCompleted('t_1'),
    )
    const block = feed.container().querySelector('[data-part="reasoning"]')
    if (block === null) throw new Error('reasoning block missing')
    expect(block.className).not.toContain('mt-1')
    expect(block.className).not.toContain('mb-2')
    const trigger = block.querySelector('button')
    // Cherry ThinkingEffect.tsx:18 — min height 28px, radius 8px, py-0.5.
    expect(trigger?.className).toContain('min-h-7')
    expect(trigger?.className).toContain('rounded-[var(--r-sm)]')
    expect(trigger?.className).toContain('py-0.5')
    // Cherry ThinkingEffect.tsx:27 — the chevron is fully opaque on row hover.
    const chevron = block.querySelector('svg')
    expect(chevron?.className.baseVal ?? chevron?.className).toContain('group-hover:opacity-100')
  })
})

describe('assistant header pieces (card U-C)', () => {
  it('the model pill is 12px plain text beside a bare 16px round mark; the body reads 1.65 line height', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '问'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '答。'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 1000 }),
      turnCompleted('t_1'),
    )
    // Cherry MessageHeader.tsx:241-248 — 12px label, no chip border or fill.
    const model = feed.container().querySelector('[data-part="assistant-model"]')
    if (model === null) throw new Error('model label missing')
    const pill = model.parentElement
    expect(pill?.className).toContain('text-[length:var(--fs-12)]')
    expect(pill?.className).not.toContain('text-[length:var(--fs-13)]')
    const mark = pill?.querySelector('span')
    expect(mark?.className).toContain('size-4')
    expect(mark?.className).toContain('rounded-full')
    expect(mark?.className).not.toContain('border')
    expect(mark?.className).not.toContain('bg-')
    // Cherry markdown.css:6 — the assistant body line height is 1.65.
    const segment = feed.container().querySelector('[data-part="assistant-message"] > div')
    expect(segment?.className).toContain('leading-[1.65]')
    expect(segment?.className).not.toContain('leading-relaxed')
  })

  // Audit 1.5 (card V-C; Cherry MessageHeader.tsx:278 gives the content slot
  // `mt-2`): the header-to-content spacing is the full 8px (the old mb-0.5 +
  // gap-1 chain read 6px) — the header carries mb-2, the rows column adds no
  // top offset of its own.
  it('the header-to-content gap is the Cherry 8px chain (audit 1.5)', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '问'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '答。'),
    )
    const header = feed.container().querySelector('[data-part="assistant-header"]')
    expect(header?.className).toContain('mb-2')
    expect(header?.className).not.toContain('mb-0.5')
    const rowsColumn = feed.container().querySelector('[data-part="assistant-header"] + div')
    expect(rowsColumn?.className).toContain('gap-1')
    expect(rowsColumn?.className).not.toContain('mt-')
  })

  // Audit 1.11 (card V-C; Cherry ThinkingBlock.tsx:179-191 — BeatLoader at
  // speedMultiplier 0.8 ≈ 1.25s per bounce). The dots stay 4px (h-1 w-1) and
  // keep the 150ms/300ms stagger; only the duration changes.
  it('the thinking beat dots bounce at the Cherry 0.8× pace (audit 1.11)', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'reasoning'),
      messageDelta('t_1', 'm_1', 'reasoning', '想一想'),
    )
    const dots = feed.container().querySelectorAll('[data-part="reasoning-pulse"] > span')
    expect(dots).toHaveLength(3)
    for (const dot of dots) {
      expect(dot.className).toContain('h-1 w-1')
      expect((dot as HTMLElement).style.animationDuration).toBe('1.25s')
    }
    expect((dots[1] as HTMLElement).style.animationDelay).toBe('150ms')
    expect((dots[2] as HTMLElement).style.animationDelay).toBe('300ms')
  })

  // Audit 1.16 (card V-C; Cherry MessagePartsRenderer.tsx:224-234 — new
  // blocks slide x:10→0 with opacity 0→1, 300ms spring-bounce-0, while the
  // turn streams): the streaming segment renders under `data-streaming` and
  // carries the appear class.
  it('a streaming segment renders under data-streaming with the block-appear entrance (audit 1.16)', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '正文'),
    )
    const segment = feed.container().querySelector('[data-part="assistant-message"]')
    expect(segment?.getAttribute('data-streaming')).toBe('true')
    expect(segment?.className).toContain('infinia-block-appear')
  })
})
