// Browser stand-in for node:module — same treatment as packages/ui's demo
// build (packages/ui/src/demo/node-module-shim.ts): the vendored component
// library calls createRequire(import.meta.url) at module load for one CJS
// interop fallback (react-error-boundary). We serve the real React namespace
// (the same module instance the rest of the bundle imports) and an empty
// fallback for any other id.
import * as React from 'react'

const registry: Record<string, unknown> = { react: React }

export function createRequire(): (id: string) => unknown {
  return (id: string) => registry[id] ?? {}
}

export default { createRequire }
