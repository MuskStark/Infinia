// §9.4 walkthrough fix 1 (deep links): the host serves the SPA from the root
// path, so the built index.html must reference its assets root-absolute
// (`/assets/…`). A relative base ('./') makes the full-page load of a nested
// route (/workflows/<id>, /sessions/<id>, /settings/<section>) resolve its
// assets against the route directory; the host's SPA fallback answers those
// with HTML and the module refuses to load — a white screen.
//
// vite.config.ts is excluded from the package tsconfig (rootDir src; it is
// typechecked by vite itself), so the contract is pinned by reading the file
// the build actually uses instead of importing it. The file read needs the
// node builtins this DOM-only tsconfig does not carry, so this test is
// excluded from `tsc -b` the same way vite.config.ts is; vitest still runs it
// (include `src/**/*.test.{ts,tsx}`).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

describe('vite build config', () => {
  it('uses the root base so nested-route full pages resolve /assets/*', () => {
    // Vitest runs from the package root, next to vite.config.ts.
    const source = readFileSync(join(process.cwd(), 'vite.config.ts'), 'utf8')
    const match = /\bbase:\s*['"]([^'"]+)['"]/.exec(source)
    expect(match).not.toBeNull()
    expect(match?.[1]).toBe('/')
  })
})
