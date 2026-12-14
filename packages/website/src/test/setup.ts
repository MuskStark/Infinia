// Test bootstrap.
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// vitest runs without globals here, so Testing Library's automatic unmount
// is registered explicitly: every test starts from an empty document.
afterEach(() => {
  cleanup()
})

// Node 26+ ships a global `localStorage` accessor that
// resolves to undefined unless --localstorage-file is passed, and in the
// vitest jsdom environment that accessor shadows jsdom's own storage. The
// app code (language persistence, theme store) touches localStorage
// directly, so when the real one is unavailable we install a minimal
// in-memory Storage. Runtime behaviour is unchanged: in a real browser
// localStorage always exists.
class MemoryStorage implements Storage {
  private readonly entries = new Map<string, string>()

  get length(): number {
    return this.entries.size
  }

  clear(): void {
    this.entries.clear()
  }

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.entries.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.entries.delete(key)
  }

  setItem(key: string, value: string): void {
    this.entries.set(key, String(value))
  }
}

const existing = (() => {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
})()

if (existing === null || existing === undefined) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: new MemoryStorage(),
    configurable: true,
    writable: true,
  })
}

// jsdom ships no matchMedia, and the vendored Drawer (vaul) probes
// `window.matchMedia('(display-mode: standalone)')` the moment a drawer
// opens. The app itself never branches on the answer in tests, so a
// permanently-false stub keeps the drawer mountable under jsdom.
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener(): void {},
      removeListener(): void {},
      addEventListener(): void {},
      removeEventListener(): void {},
      dispatchEvent: () => false,
    }),
  })
}

// jsdom ships no ResizeObserver, and the vendored Radix Select/Slider (U2
// appearance page) measure their triggers with it on mount. Nothing under
// test observes layout, so a never-calling stub keeps them mountable.
if (typeof window !== 'undefined' && typeof window.ResizeObserver !== 'function') {
  Object.defineProperty(window, 'ResizeObserver', {
    writable: true,
    configurable: true,
    value: class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  })
}

// jsdom ships no pointer-capture API, and the Radix Select trigger (U6
// general page's language picker) releases the capture it thinks it holds
// on pointerdown. Nothing under test captures pointers, so no-op stubs keep
// the select openable under jsdom.
if (typeof Element !== 'undefined' && typeof Element.prototype.hasPointerCapture !== 'function') {
  Element.prototype.hasPointerCapture = (): boolean => false
  Element.prototype.setPointerCapture = (): void => {}
  Element.prototype.releasePointerCapture = (): void => {}
}

// jsdom ships no layout, so scrollIntoView (Radix Select highlights the
// selected option by scrolling it into view) is a no-op stub.
if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = (): void => {}
}
