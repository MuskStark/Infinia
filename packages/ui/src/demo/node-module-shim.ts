// Browser stand-in for node:module.
//
// The vendored component library's bundle calls createRequire(import.meta.url)
// at module load and keeps one CJS-interop fallback: react-error-boundary is
// bundled as CommonJS and does `__require("react")` inside its factory. In a
// browser there is no require, so we serve the real React namespace (the same
// module instance the rest of the bundle imports) plus an empty fallback for
// any other id.
import * as React from 'react'

const registry: Record<string, unknown> = { react: React }

export function createRequire(): (id: string) => unknown {
  return (id: string) => registry[id] ?? {}
}

export default { createRequire }
