/// <reference lib="dom" />

import type { Platform } from './types.js'

// Browser fallback Platform (card F0.6, frontend plan §2.4): file picking via a
// dynamically created <input type="file">, external links via window.open, and
// graceful no-ops/false/empty results for everything only a desktop host can do.

export function createBrowserPlatform(): Platform {
  return {
    pickFiles(opts) {
      return new Promise<File[]>((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.multiple = opts.multiple
        if (opts.accept !== undefined && opts.accept.length > 0) {
          input.accept = opts.accept.join(',')
        }
        const settle = (files: File[]) => {
          input.remove()
          resolve(files)
        }
        input.addEventListener('change', () => {
          settle(Array.from(input.files ?? []))
        })
        // Picker dismissed without a choice: resolve empty so callers never hang.
        input.addEventListener('cancel', () => {
          settle([])
        })
        document.body?.appendChild(input)
        input.click()
      })
    },

    async pickDirectory() {
      return null
    },

    async pickFilePath() {
      return null
    },

    async openExternal(url) {
      assertHttpUrl(url)
      window.open(url, '_blank', 'noopener')
    },

    async revealInFolder() {
      return false
    },

    async copyImageToClipboard(blob) {
      if (typeof ClipboardItem === 'undefined' || navigator.clipboard?.write === undefined) {
        throw new Error('clipboard image write is unavailable in this environment')
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    },

    async copyText(text) {
      if (navigator.clipboard?.writeText === undefined) {
        throw new Error('clipboard text write is unavailable in this environment')
      }
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        throw new Error('clipboard text write failed')
      }
    },

    async notify(title, body) {
      // Without the permission already granted we stay silent, per the card.
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
        return
      }
      new Notification(title, body === undefined ? {} : { body })
    },

    windowControls: () => ({
      minimize: async () => {},
      maximize: async () => {},
      close: async () => {},
    }),

    async restartBackend() {},

    async checkForUpdate() {
      return { available: false }
    },

    capabilities: () => ({
      desktop: false,
      systemNotifications: false,
      updates: false,
    }),
  }
}

/** Only http/https may leave the app; everything else is rejected (card F0.6). */
function assertHttpUrl(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('unsupported url')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('unsupported url')
  }
}
