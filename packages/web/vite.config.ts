import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const shim = (path: string) => fileURLToPath(new URL(path, import.meta.url))

const srcRoot = dirname(shim('./src/node-module-shim.ts')) // packages/web/src
const webRoot = dirname(srcRoot) // packages/web
const repoRoot = dirname(dirname(webRoot)) // the repository root
const NOTICES_SOURCE = `${repoRoot}/THIRD-PARTY-NOTICES.md`
const NOTICES_PUBLIC_COPY = `${webRoot}/public/THIRD-PARTY-NOTICES.md`

/**
 * Carries the repository-root THIRD-PARTY-NOTICES.md as a static asset
 * (F4.10 third-party license dialog): the file is copied verbatim into
 * public/ at the start of every dev server start and build, so the copy is
 * always generated, never hand-maintained, and dist/ ships it at its root
 * where the about page fetches it.
 */
function thirdPartyNotices(): Plugin {
  return {
    name: 'infinia-third-party-notices',
    buildStart() {
      try {
        mkdirSync(dirname(NOTICES_PUBLIC_COPY), { recursive: true })
        // Validate readability before clobbering the copy (generated file).
        readFileSync(NOTICES_SOURCE, 'utf8')
        copyFileSync(NOTICES_SOURCE, NOTICES_PUBLIC_COPY)
      } catch {
        // Missing source: the about page shows its 无法加载 state — a build
        // must not fail over a notices file.
      }
    },
  }
}

// Static-hosting build (card F0.7): `vite build` emits dist/ served by
// packages/server's static directory from the root path, so the base is '/'
// (§9.4 walkthrough fix 1): a relative base made the full-page load of a
// nested route (/workflows/<id>, /sessions/<id>, /settings/<section>) resolve
// its assets against the route directory, where the SPA fallback answers with
// HTML — a white screen. Same node:module shim as the ui demo build — the
// vendored component library calls createRequire() at load time. Excluded
// from the package tsconfig (ui does the same); typechecked by vite itself,
// and the base contract is pinned by src/viteConfig.test.ts.
export default defineConfig({
  plugins: [react(), tailwindcss(), thirdPartyNotices()],
  base: '/',
  // Source maps (2026-12-03): the host serves this bundle to the desktop
  // shell, so IDE breakpoints in `src/*.tsx` only bind when the build
  // carries maps. The sources are inlined to keep maps self-contained.
  build: {
    sourcemap: true,
  },
  resolve: {
    alias: {
      'node:module': shim('./src/node-module-shim.ts'),
    },
  },
})
