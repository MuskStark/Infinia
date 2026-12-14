#!/usr/bin/env node
/**
 * check-doc-links — the docs-site content gate (docs spec: internal links
 * and anchors must resolve, no empty pages, no placeholder text, no internal
 * process ids in page bodies).
 *
 * The check itself lives in the docs package (`packages/docs`): this wrapper
 * re-runs its full pipeline (render → checks → staged link check → publish),
 * so the gate and the build share one implementation. Exit code 0 publishes;
 * exit code 1 lists every finding `file:line: message` and leaves the
 * previous output in `packages/docs/dist/site` untouched. Exit code 2 means
 * the compiled entry is missing — run the docs build (or `tsc -b`) first.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const docsDir = join(repoRoot, 'packages', 'docs')

const child = spawnSync(process.execPath, ['build.mjs'], { cwd: docsDir, stdio: 'inherit' })
process.exit(child.status ?? 1)
