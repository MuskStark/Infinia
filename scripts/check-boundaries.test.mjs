import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), 'check-boundaries.mjs')

// Same module table as the repository's architecture.json; written into each
// fixture's own policy file so the tests are hermetic.
const POLICY_MODULES = [
  { id: 'protocol', roots: ['packages/protocol'], mayImport: [], forbiddenSpecifiers: [] },
  {
    id: 'agent',
    roots: ['packages/agent'],
    mayImport: ['protocol'],
    forbiddenSpecifiers: [
      '^node:(fs|child_process|net|http|https|worker_threads|sqlite)$',
      '^better-sqlite3$',
      '^fastify$',
      '\\bfetch\\s*\\(',
    ],
  },
  { id: 'adapters', roots: ['packages/adapters'], mayImport: ['protocol', 'agent'], forbiddenSpecifiers: [] },
  { id: 'server', roots: ['packages/server'], mayImport: ['protocol', 'agent', 'adapters'], forbiddenSpecifiers: [] },
  { id: 'client', roots: ['packages/client'], mayImport: ['protocol'], forbiddenSpecifiers: [] },
  { id: 'ui', roots: ['packages/ui'], mayImport: ['protocol', 'cherry-ui'], forbiddenSpecifiers: [] },
  {
    id: 'web',
    roots: ['packages/web'],
    mayImport: ['protocol', 'client', 'ui'],
    forbiddenSpecifiers: ['^@cherrystudio/ui(/|$)'],
  },
  {
    id: 'desktop',
    roots: ['packages/desktop'],
    mayImport: ['protocol', 'client', 'ui', 'cherry-ui'],
    forbiddenSpecifiers: [],
  },
  { id: 'infinia', roots: ['apps/infinia'], mayImport: ['protocol', 'agent', 'adapters', 'server'], forbiddenSpecifiers: [] },
  {
    id: 'cherry-ui',
    roots: ['vendor/cherry-ui'],
    managed: false,
    mayImport: [],
    forbiddenSpecifiers: [],
    note: 'vendored upstream (MIT), not subject to v2 rules',
  },
]

function makeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'check-boundaries-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function writePolicy(root) {
  const policyPath = join(root, 'architecture.json')
  writeFileSync(policyPath, JSON.stringify({ modules: POLICY_MODULES }))
  return policyPath
}

function makePackage(root, moduleId) {
  const packageDir =
    moduleId === 'infinia' ? join(root, 'apps', 'infinia') : join(root, 'packages', moduleId)
  mkdirSync(join(packageDir, 'src'), { recursive: true })
  writeFileSync(
    join(packageDir, 'package.json'),
    JSON.stringify({ name: `@infinia/${moduleId}`, type: 'module', private: true }),
  )
  return packageDir
}

function writeSource(root, moduleId, fileName, content) {
  const filePath = join(makePackage(root, moduleId), 'src', fileName)
  writeFileSync(filePath, content)
  return filePath
}

function runChecker(root) {
  const result = spawnSync(
    process.execPath,
    [scriptPath, '--root', root, '--policy', writePolicy(root)],
    { encoding: 'utf8' },
  )
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

test('empty repository: no roots exist, exit code 0', (t) => {
  const root = makeFixture(t)
  const { status, output } = runChecker(root)
  assert.equal(status, 0, output)
  assert.match(output, /0 violations/)
})

test('legal downstream imports across all nine modules pass', (t) => {
  const root = makeFixture(t)
  writeSource(root, 'protocol', 'index.ts', `export const schema = { kind: 'protocol' }\n`)
  writeSource(
    root,
    'agent',
    'index.ts',
    `import { schema } from '@infinia/protocol'\nexport const loop = () => schema\n`,
  )
  writeSource(
    root,
    'adapters',
    'index.ts',
    `import { schema } from '@infinia/protocol'\nimport { loop } from '@infinia/agent'\nimport './helper'\nexport const run = () => loop() + schema.kind\n`,
  )
  writeSource(root, 'adapters', 'helper.ts', `export const helper = 1\n`)
  writeSource(
    root,
    'server',
    'index.ts',
    `import { schema } from '@infinia/protocol'\nimport { loop } from '@infinia/agent'\nimport { run } from '@infinia/adapters'\nexport const serve = () => run() + loop() + schema.kind\n`,
  )
  writeSource(root, 'client', 'index.ts', `import { schema } from '@infinia/protocol'\nexport const api = schema\n`)
  writeSource(root, 'ui', 'index.ts', `import { schema } from '@infinia/protocol'\nexport const button = schema\n`)
  writeSource(
    root,
    'web',
    'index.ts',
    `import { schema } from '@infinia/protocol'\nimport { api } from '@infinia/client'\nexport const page = () => api\n`,
  )
  writeSource(
    root,
    'desktop',
    'index.ts',
    `import { schema } from '@infinia/protocol'\nimport { api } from '@infinia/client'\nexport const shell = () => api\n`,
  )
  writeSource(
    root,
    'infinia',
    'main.ts',
    `import { serve } from '@infinia/server'\nimport { run } from '@infinia/adapters'\nimport { loop } from '@infinia/agent'\nimport { schema } from '@infinia/protocol'\nserve()\nrun()\nloop()\nschema\n`,
  )

  const { status, output } = runChecker(root)
  assert.equal(status, 0, output)
})

test('reverse dependency (protocol importing agent) is rejected', (t) => {
  const root = makeFixture(t)
  writeSource(root, 'agent', 'index.ts', `export const loop = () => 1\n`)
  writeSource(
    root,
    'protocol',
    'index.ts',
    `import { loop } from '@infinia/agent'\nexport const schema = loop\n`,
  )

  const { status, output } = runChecker(root)
  assert.equal(status, 1, output)
  assert.match(output, /packages\/protocol\/src\/index\.ts:\d+/)
  assert.match(output, /'agent'.*not in mayImport of 'protocol'/)
})

test('agent importing node:fs is rejected', (t) => {
  const root = makeFixture(t)
  writeSource(
    root,
    'agent',
    'index.ts',
    `import { readFileSync } from 'node:fs'\nexport const load = () => readFileSync\n`,
  )

  const { status, output } = runChecker(root)
  assert.equal(status, 1, output)
  assert.match(output, /packages\/agent\/src\/index\.ts:\d+/)
  assert.match(output, /forbiddenSpecifiers/)
})

test('agent calling fetch directly is rejected', (t) => {
  const root = makeFixture(t)
  writeSource(
    root,
    'agent',
    'index.ts',
    `export async function get(url) {\n  return fetch(url)\n}\n`,
  )

  const { status, output } = runChecker(root)
  assert.equal(status, 1, output)
  assert.match(output, /packages\/agent\/src\/index\.ts:\d+/)
  assert.ok(output.includes('\\bfetch\\s*\\('), output)
})

test('ui importing client is rejected', (t) => {
  const root = makeFixture(t)
  writeSource(root, 'client', 'index.ts', `export const api = 1\n`)
  writeSource(root, 'ui', 'index.ts', `import { api } from '@infinia/client'\nexport const button = api\n`)

  const { status, output } = runChecker(root)
  assert.equal(status, 1, output)
  assert.match(output, /packages\/ui\/src\/index\.ts:\d+/)
  assert.match(output, /'client'.*not in mayImport of 'ui'/)
})

test('web importing @cherrystudio/ui is rejected — web wraps it via @infinia/ui instead (card F0.2)', (t) => {
  const root = makeFixture(t)
  // Register the vendored upstream's workspace name so the fixture matches the
  // real repository: '@cherrystudio/ui' resolves to module 'cherry-ui', which
  // is not in web's mayImport. ui itself wrapping upstream stays legal.
  const vendorDir = join(root, 'vendor', 'cherry-ui')
  mkdirSync(vendorDir, { recursive: true })
  writeFileSync(join(vendorDir, 'package.json'), JSON.stringify({ name: '@cherrystudio/ui', private: true }))
  writeSource(root, 'ui', 'index.ts', `export { Button } from '@cherrystudio/ui'\nexport const button = Button\n`)
  writeSource(root, 'web', 'index.ts', `import { Button } from '@cherrystudio/ui'\nexport const page = () => Button\n`)
  // Subpath imports of the upstream are forbidden for web just the same.
  writeSource(root, 'web', 'hooks.ts', `export * from '@cherrystudio/ui/hooks'\n`)

  const { status, output } = runChecker(root)
  assert.equal(status, 1, output)
  assert.match(output, /packages\/web\/src\/index\.ts:\d+/)
  assert.match(output, /import of module 'cherry-ui' via '@cherrystudio\/ui' is not in mayImport of 'web'/)
  assert.match(output, /packages\/web\/src\/hooks\.ts:\d+/)
  assert.match(output, /'@cherrystudio\/ui\/hooks' is not in mayImport of 'web'/)
})

test('tsconfig paths declaration is rejected', (t) => {
  const root = makeFixture(t)
  const webDir = makePackage(root, 'web')
  writeFileSync(
    join(webDir, 'tsconfig.json'),
    JSON.stringify({
      extends: '../../tsconfig.base.json',
      compilerOptions: { paths: { '@infinia/*': ['./src/*'] } },
    }),
  )
  writeSource(root, 'web', 'index.ts', `export const page = 1\n`)

  const { status, output } = runChecker(root)
  assert.equal(status, 1, output)
  assert.match(output, /packages\/web\/tsconfig\.json/)
  assert.match(output, /"paths"/)
})

test('relative import resolving into another module is rejected', (t) => {
  const root = makeFixture(t)
  writeSource(root, 'agent', 'index.ts', `export const loop = () => 1\n`)
  writeSource(
    root,
    'protocol',
    'index.ts',
    `import { loop } from '../../agent/src/index'\nexport const schema = loop\n`,
  )

  const { status, output } = runChecker(root)
  assert.equal(status, 1, output)
  assert.match(output, /packages\/protocol\/src\/index\.ts:\d+/)
  assert.match(output, /relative import resolves into module 'agent'/)
})

test('*.test.* files and dist/ directories are excluded from scanning', (t) => {
  const root = makeFixture(t)
  const agentDir = makePackage(root, 'agent')
  writeFileSync(
    join(agentDir, 'src', 'index.test.ts'),
    `import { readFileSync } from 'node:fs'\nexport const probe = () => fetch('/x')\n`,
  )
  mkdirSync(join(agentDir, 'dist'), { recursive: true })
  writeFileSync(join(agentDir, 'dist', 'index.ts'), `import 'node:fs'\n`)

  const { status, output } = runChecker(root)
  assert.equal(status, 0, output)
})
