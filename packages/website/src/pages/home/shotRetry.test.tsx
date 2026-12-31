import { fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * A shot that fails to load asks again (specs/website R45). Since the v4
 * home (2026-12-25) the first screen is the code-drawn canvas (R49), so the
 * shots left on the page are the four feature images of R50 — the retry
 * stays theirs. jsdom loads no image, so every shot fires `error` on mount —
 * which is exactly the situation to exercise.
 */

const BOOTSTRAP: SiteBootstrap = { config: DEFAULT_SITE_CONFIG, account: null }

afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
})

describe('E33 a failed shot asks again', () => {
  it('re-requests the shot with growing delays, four times at most', () => {
    vi.useFakeTimers()
    localStorage.setItem('infinia.site.lang', 'zh')
    const { container } = render(<App bootstrap={BOOTSTRAP} />)
    const shot = container.querySelector<HTMLImageElement>('article[data-part="feature"] img')
    expect(shot).toBeTruthy()
    if (!shot) {
      return
    }
    const src = '/shots/chat-light-1x.webp'
    const sets: Array<string | null> = []
    Object.defineProperty(shot, 'srcset', {
      configurable: true,
      get: () => sets.at(-1) ?? '',
      set: (value: string) => {
        sets.push(value)
      },
    })
    const requests: string[] = []
    Object.defineProperty(shot, 'src', {
      configurable: true,
      get: () => requests.at(-1) ?? src,
      set: (value: string) => {
        requests.push(value)
      },
    })

    fireEvent.error(shot)
    vi.advanceTimersByTime(499)
    expect(requests).toEqual([])
    vi.advanceTimersByTime(1)
    expect(requests).toEqual([src])
    expect(shot.dataset.retry).toBe('1')

    for (const delay of [1000, 2000, 4000]) {
      fireEvent.error(shot)
      vi.advanceTimersByTime(delay - 1)
      const before = requests.length
      expect(requests).toHaveLength(before)
      vi.advanceTimersByTime(1)
      expect(requests).toHaveLength(before + 1)
    }
    expect(requests).toEqual([src, src, src, src])

    fireEvent.error(shot)
    vi.advanceTimersByTime(10000)
    expect(requests).toHaveLength(4)
    expect(shot.dataset.retry).toBe('4')
  })

  it('is wired to every shot on the page', () => {
    localStorage.setItem('infinia.site.lang', 'zh')
    const { container } = render(<App bootstrap={BOOTSTRAP} />)
    // The v4 first screen is the canvas: the feature images are the page's
    // only shots (R49, R50).
    expect(container.querySelectorAll('[data-part="hero-shot"]')).toHaveLength(0)
    const shots = container.querySelectorAll<HTMLImageElement>('article[data-part="feature"] img')
    expect(shots.length).toBe(4)
    for (const shot of shots) {
      fireEvent.error(shot)
      expect(shot.dataset.retry).toBe('1')
    }
  })
})
