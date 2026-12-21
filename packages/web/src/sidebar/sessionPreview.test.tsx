// Card W-E acceptance, data-seam half (specs/web R162 / specs/http R48): the
// preview texts derive from the hydrated view fold exactly like the server
// route (whitespace folded to single spaces, code-point-capped at 200), a
// non-hydrated session lazily fetches ONCE per session per page life (the
// in-memory cache never retries a failure, never toasts), the time renders
// `YYYY-MM-DD HH:mm` local, and the hover group closes on Escape / blur /
// scroll / row removal while keyboard focus never opens it.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApi, initialView, type Api, type SessionView } from '@infinia/v2-client'
import type { SessionPreview } from '@infinia/v2-protocol'

import {
  fetchPreviewTexts,
  foldPreviewText,
  formatPreviewTime,
  previewTextsOfView,
  previewTextsSource,
  resetSessionPreviewCacheForTests,
  useSessionPreviewGroup,
  useSessionPreviewGroupController,
  type PreviewTexts,
  type SessionPreviewGroupValue,
} from './sessionPreview.js'
import {
  ingestEvent,
  markSessionViewHydrated,
  resetSessionViews,
} from '../chat/session/viewStore.js'

afterEach(() => {
  cleanup()
  resetSessionPreviewCacheForTests()
  resetSessionViews()
})

// ─── fold + derivation (specs/http R48 semantics, client-side mirror) ───

describe('foldPreviewText', () => {
  it('collapses runs of whitespace to single spaces', () => {
    expect(foldPreviewText('帮我写一个脚本\n注意换行\t  。')).toBe('帮我写一个脚本 注意换行 。')
  })
  it('code-point-truncates to 200 characters', () => {
    expect(foldPreviewText('x'.repeat(250)).length).toBe(200)
    // An astral pair counts as TWO code points, not one UTF-16 unit.
    expect([...foldPreviewText(`${'𝔸'.repeat(120)}${'y'.repeat(120)}`)].length).toBe(200)
  })
  it('keeps an empty string empty (the card omits the line)', () => {
    expect(foldPreviewText('')).toBe('')
    expect(foldPreviewText('   ')).toBe(' ')
  })
})

function viewOf(overrides: Partial<SessionView>): SessionView {
  return { ...initialView, ...overrides }
}

describe('previewTextsOfView', () => {
  it('derives the first user text and the last text part like the server route (R48)', () => {
    const view = viewOf({
      timeline: [
        { kind: 'user-message', turnId: 't1', text: '帮我写一个脚本\n注意换行', attachments: [] },
        { kind: 'user-message', turnId: 't2', text: '第二条', attachments: [] },
      ],
      parts: [
        { messageId: 'm1', part: 'text', text: '第一段回复', done: true },
        { messageId: 'm1', part: 'reasoning', text: '思考', done: true },
        { messageId: 'm2', part: 'text', text: '最后一段回复\n第二行', done: true },
      ],
    })
    expect(previewTextsOfView(view)).toEqual({
      firstUserText: '帮我写一个脚本 注意换行',
      lastAssistantText: '最后一段回复 第二行',
    })
  })
  it('a reasoning part after the last text part does not win (text parts only)', () => {
    const view = viewOf({
      parts: [
        { messageId: 'm1', part: 'text', text: '回复', done: true },
        { messageId: 'm1', part: 'reasoning', text: '思考', done: true },
      ],
    })
    expect(previewTextsOfView(view).lastAssistantText).toBe('回复')
  })
  it('absent sides are null', () => {
    expect(previewTextsOfView(initialView)).toEqual({ firstUserText: null, lastAssistantText: null })
    const view = viewOf({ timeline: [{ kind: 'user-message', turnId: 't1', text: '问', attachments: [] }] })
    expect(previewTextsOfView(view)).toEqual({ firstUserText: '问', lastAssistantText: null })
  })
})

// ─── time format (R162: YYYY-MM-DD HH:mm, local zone) ───

describe('formatPreviewTime', () => {
  it('formats as local YYYY-MM-DD HH:mm', () => {
    const at = new Date(2026, 11, 16, 9, 5)
    expect(formatPreviewTime(at.toISOString())).toBe('2026-12-16 09:05')
  })
  it('pads single-digit months, days, hours and minutes', () => {
    const at = new Date(2026, 0, 3, 7, 42)
    expect(formatPreviewTime(at.toISOString())).toBe('2026-01-03 07:42')
  })
  it('an unparseable stamp renders empty (the line still shows the label)', () => {
    expect(formatPreviewTime('not-a-date')).toBe('')
  })
})

// ─── lazy fetch + page-memory cache (R162 data path, non-hydrated sessions) ───

function apiWithPreview(preview: (sessionId: string) => Promise<SessionPreview>): Api {
  const real = createApi({
    fetch: async () => new Response('', { status: 404 }),
    baseUrl: 'http://127.0.0.1:8787',
    token: 'test-token',
  })
  // Only `sessions.preview` is intercepted; the rest of the Api is inert here.
  return { ...real, sessions: { ...real.sessions, preview } }
}

describe('fetchPreviewTexts (page-memory cache)', () => {
  it('fetches once per session and reuses the cached promise on the second call', async () => {
    const preview = vi.fn(async () => ({ firstUserText: '首条', lastAssistantText: null }))
    const api = apiWithPreview(preview)
    const first: PreviewTexts = await fetchPreviewTexts(api, 's_1')
    expect(first).toEqual({ firstUserText: '首条', lastAssistantText: null })
    expect(await fetchPreviewTexts(api, 's_1')).toEqual(first)
    expect(preview).toHaveBeenCalledTimes(1)
    // A DIFFERENT session has its own cache slot.
    await fetchPreviewTexts(api, 's_2')
    expect(preview).toHaveBeenCalledTimes(2)
  })
  it('a failure resolves to nulls, is cached (no retry) and never throws', async () => {
    const preview = vi.fn(async () => {
      throw new Error('network gone')
    })
    const api = apiWithPreview(preview)
    const failed: PreviewTexts = { firstUserText: null, lastAssistantText: null }
    expect(await fetchPreviewTexts(api, 's_err')).toEqual(failed)
    expect(await fetchPreviewTexts(api, 's_err')).toEqual(failed)
    expect(preview).toHaveBeenCalledTimes(1)
  })
  it('resetSessionPreviewCacheForTests clears the page memory', async () => {
    const preview = vi.fn(async () => ({ firstUserText: null, lastAssistantText: null }))
    const api = apiWithPreview(preview)
    await fetchPreviewTexts(api, 's_1')
    resetSessionPreviewCacheForTests()
    await fetchPreviewTexts(api, 's_1')
    expect(preview).toHaveBeenCalledTimes(2)
  })
})

// ─── source pick: hydrated view first, lazy fetch otherwise (R162) ───

describe('previewTextsSource', () => {
  it('a session whose store is hydrated reads the view (no fetch)', () => {
    markSessionViewHydrated('s_open')
    expect(previewTextsSource('s_open')).toBe('view')
  })
  it('an unknown session lazy-fetches', () => {
    expect(previewTextsSource('s_never_opened')).toBe('fetch')
  })
  it('a session with live frames but no replay boundary still lazy-fetches', () => {
    act(() => {
      ingestEvent({
        seq: 1,
        ts: '2026-12-16T08:00:00Z',
        sessionId: 's_live',
        turnId: 't1',
        type: 'turn.started',
        payload: { turnId: 't1' },
      })
    })
    expect(previewTextsSource('s_live')).toBe('fetch')
  })
})

// ─── the hover group (Cherry SessionHoverPreviewGroup, simplified faithful) ───

function ControllerProbe({ onReady }: { onReady: (group: SessionPreviewGroupValue) => void }): null {
  const group = useSessionPreviewGroupController()
  onReady(group)
  return null
}

interface ControllerProbeBox {
  /** The controller as of the LATEST render (the identity changes on open/close). */
  readonly group: SessionPreviewGroupValue
  unmount: () => void
}

function renderController(): ControllerProbeBox {
  let latest: SessionPreviewGroupValue | null = null
  const { unmount } = render(
    <ControllerProbe
      onReady={(value) => {
        latest = value
      }}
    />,
  )
  if (latest === null) throw new Error('controller probe failed')
  return {
    get group(): SessionPreviewGroupValue {
      const current: SessionPreviewGroupValue | null = latest
      if (current === null) throw new Error('controller probe failed')
      return current
    },
    unmount,
  }
}

describe('useSessionPreviewGroupController (dismissal discipline)', () => {
  it('a delayed open only lands when the pointer candidate still matches', () => {
    const probe = renderController()
    expect(probe.group.activeId).toBeNull()
    // Keyboard focus fires Radix's open with no pointer candidate → ignored.
    act(() => {
      probe.group.change('s_a', true)
    })
    expect(probe.group.activeId).toBeNull()
    // Pointer enter then the delayed open → opens.
    act(() => {
      probe.group.enter('s_a')
      probe.group.change('s_a', true)
    })
    expect(probe.group.activeId).toBe('s_a')
    probe.unmount()
  })

  it('Escape / window blur close now and cancel the pending candidate', () => {
    const probe = renderController()
    act(() => {
      probe.group.enter('s_a')
      probe.group.change('s_a', true)
    })
    expect(probe.group.activeId).toBe('s_a')
    // The document keydown capture: Escape closes the open card.
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(probe.group.activeId).toBeNull()
    // …and the pending candidate is gone: a late Radix open must not re-open.
    act(() => {
      probe.group.enter('s_a')
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      probe.group.change('s_a', true)
    })
    expect(probe.group.activeId).toBeNull()
    // Window blur closes too.
    act(() => {
      probe.group.enter('s_a')
      probe.group.change('s_a', true)
      window.dispatchEvent(new Event('blur'))
    })
    expect(probe.group.activeId).toBeNull()
    probe.unmount()
  })

  it('a second row moves the single card; leaving clears the candidate; removal closes', () => {
    const probe = renderController()
    act(() => {
      probe.group.enter('s_a')
      probe.group.change('s_a', true)
    })
    // Hover a second row before A's open lands: the pointer leaving A closes
    // its card (Radix's closeDelay) and A's late open timer must not land.
    act(() => {
      probe.group.leave('s_a')
      probe.group.change('s_a', false)
      probe.group.enter('s_b')
      probe.group.change('s_a', true) // late timer of A
    })
    expect(probe.group.activeId).toBeNull()
    act(() => {
      probe.group.change('s_b', true)
    })
    expect(probe.group.activeId).toBe('s_b')
    // The row unmounting (filter, delete) must close its card.
    act(() => {
      probe.group.remove('s_b')
    })
    expect(probe.group.activeId).toBeNull()
    probe.unmount()
  })

  it('a closed change for another row does not clear the open card', () => {
    const probe = renderController()
    act(() => {
      probe.group.enter('s_a')
      probe.group.change('s_a', true)
    })
    act(() => {
      probe.group.change('s_b', false)
    })
    expect(probe.group.activeId).toBe('s_a')
    probe.unmount()
  })
})

describe('useSessionPreviewGroup without a provider (bare row renders)', () => {
  it('the context default is a disabled group: no card ever opens', () => {
    let group: SessionPreviewGroupValue | null = null
    const Probe = (): null => {
      group = useSessionPreviewGroup()
      return null
    }
    render(<Probe />)
    if (group === null) throw new Error('probe failed')
    const disabled: SessionPreviewGroupValue = group
    act(() => {
      disabled.enter('s_a')
      disabled.change('s_a', true)
    })
    expect(disabled.activeId).toBeNull()
  })
})
