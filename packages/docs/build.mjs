#!/usr/bin/env node
// Launcher for the compiled build entry (see src/main.ts). `tsc -b` must
// have produced dist/main.js first — the package's build script chains them.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
const entry = join(root, 'dist', 'main.js')
if (!existsSync(entry)) {
  process.stderr.write('docs: dist/main.js is missing — run `tsc -b tsconfig.json` first\n')
  process.exit(2)
}
const child = spawnSync(process.execPath, [entry], { stdio: 'inherit' })
process.exit(child.status ?? 1)
