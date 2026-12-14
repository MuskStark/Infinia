import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { runPipeline } from './pipeline.js'

/**
 * Build entry (compiled to `dist/main.js` and launched by `build.mjs`):
 * renders the whole site, runs every content gate and publishes to
 * `dist/site` — or lists the gate errors with exit code 1, leaving the
 * previous output untouched.
 */

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const result = runPipeline({ packageRoot, outDir: join(packageRoot, 'dist') })

if (result.ok) {
  process.stdout.write(`docs: published ${result.pageCount} pages to ${result.publishedTo}\n`)
  process.exit(0)
}
process.stderr.write(`docs: build failed with ${result.errors.length} problem(s)\n`)
for (const error of result.errors) {
  const where = error.line === undefined ? error.file : `${error.file}:${error.line}`
  process.stderr.write(`  ${where}: ${error.message}\n`)
}
process.exit(1)
