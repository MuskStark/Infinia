// Host bootstrap (§9.4「前端对齐真实宿主」): the real host injects
// `window.__INFINIA__ = { baseUrl?, token? }` into the page before this bundle
// runs; from then on every API call and event stream carries
// `Authorization: Bearer <token>`. When the host injected nothing the token
// resolves to '' (the client sends no Authorization header at all) and the
// base URL falls back to the page's own origin — a combination that only
// works against a loopback dev server. This module only reads and resolves;
// the injection itself belongs to the host card.
//
// F7.1 desktop injection: the desktop CSP blocks inline scripts, so no
// `window.__INFINIA__` is written there — the token and port arrive through
// the preload `bootstrap` channel instead (`window.infiniaDesktop`,
// platform/desktopBridge.ts). `resolveHostBootstrap` is the one async entry
// point main.tsx awaits before the first render: it registers the
// bridge-backed Platform in the registry and republishes the resolved values
// through the documented injection channel so every synchronous reader
// (XHR uploads, SSE seams, the startup gate) keeps working unchanged.
import { setPlatform } from '@infinia/v2-client'

import { createDesktopPlatformFromBridge, getDesktopBridge } from '../platform/desktopBridge.js'

/** The shape the real host injects as `window.__INFINIA__`; both fields optional. */
export interface InfiniaHostBootstrap {
  /** Server origin, e.g. `http://127.0.0.1:8787`; default: the page origin. */
  baseUrl?: string
  /** Bearer token minted by the host; default '' (loopback dev only). */
  token?: string
}

declare global {
  interface Window {
    __INFINIA__?: InfiniaHostBootstrap | undefined
  }
}

/** Resolved bootstrap: the values every browser client/seam should be built with. */
export interface ResolvedHostBootstrap {
  baseUrl: string
  token: string
}

/**
 * Reads `window.__INFINIA__` at call time and resolves the defaults: an
 * injected `baseUrl` wins over the page origin, an injected `token` wins over
 * ''. Missing or empty `token` resolves to '' so the client omits the header.
 * A blank `baseUrl` ('' or whitespace-only — the hosted mode injects '' when
 * the window was opened without an explicit server origin) also counts as
 * unset: `new URL(path, '')` would throw `Invalid URL` and take the whole
 * startup gate down with it, so it falls back to the page origin.
 */
export function readHostBootstrap(): ResolvedHostBootstrap {
  const injected = window.__INFINIA__
  const injectedBaseUrl = injected?.baseUrl ?? ''
  const baseUrl = injectedBaseUrl.trim() === '' ? window.location.origin : injectedBaseUrl
  return {
    baseUrl,
    token: injected?.token ?? '',
  }
}

/**
 * The raw injection, or undefined when the host injected nothing at all. The
 * startup gate (F6.1) needs the distinction `readHostBootstrap` erases: a
 * present-but-tokenless injection means "open the page from inside the app",
 * while a wholly absent injection is the documented loopback-dev fallback.
 */
export function readInjectedBootstrap(): InfiniaHostBootstrap | undefined {
  return window.__INFINIA__
}

/**
 * F7.1: resolves the bootstrap asynchronously. When the preload bridge is
 * present the desktop path wins — the desktop Platform is registered in the
 * client registry (`setPlatform`) before first render, and token/port come
 * from the one-shot `platform:bootstrap` channel. Without a bridge this is
 * exactly `readHostBootstrap()`.
 */
export async function resolveHostBootstrap(): Promise<ResolvedHostBootstrap> {
  const bridge = getDesktopBridge()
  if (bridge === null) return readHostBootstrap()
  setPlatform(createDesktopPlatformFromBridge(bridge))
  const boot = await bridge.bootstrap()
  const resolved: ResolvedHostBootstrap = {
    baseUrl: `http://127.0.0.1:${boot.port}`,
    token: boot.token,
  }
  // Republish through the documented injection channel so the synchronous
  // readers (XHR uploads, SSE seams, the startup gate) see the same values.
  window.__INFINIA__ = resolved
  return resolved
}
