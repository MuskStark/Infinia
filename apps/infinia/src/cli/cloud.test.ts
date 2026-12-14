// `infinia cloud` (card R10.20, spec specs/cli/SPEC.md R14 + E17–E19): the
// serve boot line and public key, the usage/runtime exit-code table and the
// seed → admin-list → signed-catalog path, everything against a temporary
// data directory.
import { createServer } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { captureIo } from './test-io.js'
import { runCloud } from './cloud.js'
import { openCloudContext } from '../cloud/context.js'

/** A free TCP port: bind once on port 0, read the assigned port, release. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => (port > 0 ? resolve(port) : reject(new Error('no free port'))))
    })
  })
}

/** Waits until `probe` turns true (50 ms poll); throws after `deadlineMs`. */
async function waitFor(probe: () => boolean, deadlineMs = 10_000): Promise<void> {
  const deadline = Date.now() + deadlineMs
  while (!probe()) {
    if (Date.now() > deadline) throw new Error('condition not reached in time')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

const DOC_TOOLS_MANIFEST = {
  kind: 'infinia-plugin',
  specVersion: 1,
  id: 'app.infinia.doc-tools',
  name: 'Doc Tools',
  description: 'Docs.',
  version: '1.2.0',
  mcpServers: [
    { name: 'writer', transport: 'stdio', command: 'mcp/writer.mjs', args: ['--quiet'] },
    { name: 'remote', transport: 'http', url: 'https://api.example.com/mcp' },
  ],
  skills: [{ path: 'skills/doc-writer' }],
}

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-cloud-cli-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('cloud serve — E17 startup and public key', () => {
  it('E17: prints the listening line and the key JSON, creates the data dir, serves, exits 0 on SIGINT', async () => {
    const port = await freePort()
    const dataDir = join(tmp, 'data')
    const io = captureIo()
    const done = runCloud(['cloud', 'serve', '--port', String(port), '--data-dir', dataDir], {}, io)
    await waitFor(() => io.lines.length >= 2)

    expect(io.lines[0]).toBe(`infinia cloud: listening on http://127.0.0.1:${String(port)}`)
    const key = JSON.parse(io.lines[1] ?? '{}') as { keyId?: string; publicKey?: string }
    expect(key.keyId).toMatch(/^k_[0-9a-f]{8}$/)
    expect(key.publicKey).toMatch(/^[A-Za-z0-9+/]{43}=$/)
    expect(existsSync(join(dataDir, 'cloud', 'keys', 'store-ed25519.json'))).toBe(true)
    expect(existsSync(join(dataDir, 'cloud', 'cloud.sqlite'))).toBe(true)

    const config = await fetch(`http://127.0.0.1:${String(port)}/api/v1/site/config`)
    expect(config.status).toBe(200)
    expect(((await config.json()) as { name?: string }).name).toBe('Infinia')
    const health = await fetch(`http://127.0.0.1:${String(port)}/api/v1/health`)
    expect(health.status).toBe(200)

    process.kill(process.pid, 'SIGINT')
    expect(await done).toBe(0)
  }, 30_000)
})

describe('cloud — E18 usage and runtime errors', () => {
  it('E18: --origin with a path exits 1 with usage on stderr', async () => {
    const io = captureIo()
    expect(await runCloud(['cloud', 'serve', '--origin', 'https://a.example/x'], {}, io)).toBe(1)
    expect(io.errors[0]?.startsWith('infinia: ')).toBe(true)
    expect(io.errors.join('\n')).toContain('usage: infinia cloud')
  })

  it('E18: an unknown cloud subcommand exits 1 with usage on stderr', async () => {
    const io = captureIo()
    expect(await runCloud(['cloud', 'nope'], {}, io)).toBe(1)
    expect(io.errors[0]?.startsWith('infinia: ')).toBe(true)
    expect(io.errors.join('\n')).toContain('usage: infinia cloud')
  })

  it('E18: suspending a missing package exits 2 and says package not found', async () => {
    const io = captureIo()
    expect(
      await runCloud(['cloud', 'admin', 'suspend', 'app.infinia.missing', '--data-dir', tmp], {}, io),
    ).toBe(2)
    expect(io.errors.join('\n')).toContain('package not found')
  })

  it('E18: audit --limit 0 is a usage error (exit 1)', async () => {
    const io = captureIo()
    expect(await runCloud(['cloud', 'audit', '--limit', '0', '--data-dir', tmp], {}, io)).toBe(1)
    expect(io.errors.join('\n')).toContain('usage: infinia cloud')
  })
})

describe('cloud — keys show and audit bounds', () => {
  it('keys show prints the stored key as one JSON line (same shape as the serve line)', async () => {
    const dataDir = join(tmp, 'keyed')
    const opened = await openCloudContext(dataDir)
    opened.close()
    const io = captureIo()
    expect(await runCloud(['cloud', 'keys', 'show', '--data-dir', dataDir], {}, io)).toBe(0)
    expect(io.lines).toHaveLength(1)
    const printed = JSON.parse(io.lines[0] ?? '{}') as { keyId?: string; publicKey?: string }
    const stored = JSON.parse(await readFile(join(dataDir, 'cloud', 'keys', 'store-ed25519.json'), 'utf8')) as {
      keyId?: string
      publicKey?: string
    }
    expect(printed.keyId).toBe(stored.keyId)
    expect(printed.publicKey).toBe(stored.publicKey)
  })

  it('keys show on an uninitialized data directory is a runtime error (exit 2)', async () => {
    const io = captureIo()
    expect(await runCloud(['cloud', 'keys', 'show', '--data-dir', join(tmp, 'empty')], {}, io)).toBe(2)
  })

  it('audit --limit 1001 is a usage error; the default 50 passes', async () => {
    const dataDir = join(tmp, 'audited')
    const io = captureIo()
    expect(await runCloud(['cloud', 'audit', '--limit', '1001', '--data-dir', dataDir], {}, io)).toBe(1)
    expect(await runCloud(['cloud', 'audit', '--data-dir', dataDir], {}, captureIo())).toBe(0)
  })
})

describe('cloud seed and admin — E19', () => {
  it('E19: seeds the doc-tools package, skips it on rerun, lists it published, catalog verifies, grant-admin refuses', async () => {
    // Build the specs/packages E1 fixture bytes with the CLI packager.
    const { createStoreZip } = await import('./package.js')
    const ipk = createStoreZip([
      { name: 'plugin.json', data: Buffer.from(JSON.stringify(DOC_TOOLS_MANIFEST)) },
      { name: 'mcp/writer.mjs', data: Buffer.from('// writer stub\n') },
      {
        name: 'skills/doc-writer/SKILL.md',
        data: Buffer.from('---\nname: Doc Writer\ndescription: Writes docs.\n---\nWrite docs.\n'),
      },
    ])
    const dataDir = join(tmp, 'seeded')
    const seedDir = join(dataDir, 'seed')
    mkdirSync(seedDir, { recursive: true })
    writeFileSync(join(seedDir, 'app.infinia.doc-tools-1.2.0.ipk'), ipk)

    // The directory has been "initialized by a serve" once: the same context
    // serve opens (E19's Given calls for it; opening it is the same step).
    const initialized = await openCloudContext(dataDir)
    initialized.close()

    const first = captureIo()
    expect(await runCloud(['cloud', 'seed', '--data-dir', dataDir, '--packages', seedDir], {}, first)).toBe(0)
    expect(first.lines.join('\n')).toContain('seeded app.infinia.doc-tools@1.2.0')
    // specs/store R18: the bytes live at `<dataDir>/cloud/packages/<id>/<version>.ipk`,
    // the path the operator docs describe.
    const stored = join(dataDir, 'cloud', 'packages', 'app.infinia.doc-tools', '1.2.0.ipk')
    expect(existsSync(stored)).toBe(true)
    expect(await readFile(stored)).toEqual(ipk)

    const second = captureIo()
    expect(await runCloud(['cloud', 'seed', '--data-dir', dataDir, '--packages', seedDir], {}, second)).toBe(0)
    expect(second.lines.join('\n')).toContain('skipped app.infinia.doc-tools@1.2.0')

    const listing = captureIo()
    expect(await runCloud(['cloud', 'admin', 'list', '--data-dir', dataDir], {}, listing)).toBe(0)
    const row = listing.lines.find((line) => line.startsWith('app.infinia.doc-tools\t'))
    expect(row).toBeDefined()
    expect(row?.split('\t')[1]).toBe('published')

    // The signed catalog carries the package with a verified publisher.
    const port = await freePort()
    const io = captureIo()
    const served = runCloud(['cloud', 'serve', '--port', String(port), '--data-dir', dataDir], {}, io)
    await waitFor(() => io.lines.length >= 2)
    const catalog = (await (await fetch(`http://127.0.0.1:${String(port)}/api/v1/store/catalog`)).json()) as {
      payload: string
    }
    const document = JSON.parse(catalog.payload) as {
      packages: Array<{ id: string; publisher: { verified: boolean } }>
    }
    expect(document.packages.map((entry) => entry.id)).toContain('app.infinia.doc-tools')
    expect(document.packages.find((entry) => entry.id === 'app.infinia.doc-tools')?.publisher.verified).toBe(true)
    process.kill(process.pid, 'SIGINT')
    expect(await served).toBe(0)

    const grant = captureIo()
    expect(
      await runCloud(['cloud', 'admin', 'grant-admin', 'nobody@example.com', '--data-dir', dataDir], {}, grant),
    ).toBe(2)
  }, 60_000)
})

describe('cloud admin grant/revoke — R27 〔2026-12-13 补 · 付费预留〕', () => {
  it('grants and revokes an entitlement for a seeded account, with the spec output lines and usage refusals', async () => {
    const { createStoreZip } = await import('./package.js')
    const ipk = createStoreZip([
      { name: 'plugin.json', data: Buffer.from(JSON.stringify(DOC_TOOLS_MANIFEST)) },
      { name: 'mcp/writer.mjs', data: Buffer.from('// writer stub\n') },
      {
        name: 'skills/doc-writer/SKILL.md',
        data: Buffer.from('---\nname: Doc Writer\ndescription: Writes docs.\n---\nWrite docs.\n'),
      },
    ])
    const dataDir = join(tmp, 'grants')
    const seedDir = join(dataDir, 'seed')
    mkdirSync(seedDir, { recursive: true })
    writeFileSync(join(seedDir, 'app.infinia.doc-tools-1.2.0.ipk'), ipk)
    const email = 'grant-cli@example.com'
    const seeded = captureIo()
    expect(
      await runCloud(['cloud', 'seed', '--data-dir', dataDir, '--packages', seedDir, '--email', email, '--password', 'correct horse'], {}, seeded),
    ).toBe(0)

    // Grant, idempotent re-grant with a new expiry, read-back via audit? no:
    // the output lines are the CLI contract (specs/cli R14).
    const grant = captureIo()
    expect(await runCloud(['cloud', 'admin', 'grant', email, 'app.infinia.doc-tools', '--data-dir', dataDir], {}, grant)).toBe(0)
    expect(grant.lines).toEqual([`${email} app.infinia.doc-tools granted permanent`])

    const until = captureIo()
    expect(
      await runCloud(
        ['cloud', 'admin', 'grant', email, 'app.infinia.doc-tools', '--until', '2027-06-01T00:00:00Z', '--data-dir', dataDir],
        {},
        until,
      ),
    ).toBe(0)
    expect(until.lines).toEqual([`${email} app.infinia.doc-tools granted --until 2027-06-01T00:00:00.000Z`])

    const revoke = captureIo()
    expect(await runCloud(['cloud', 'admin', 'revoke', email, 'app.infinia.doc-tools', '--data-dir', dataDir], {}, revoke)).toBe(0)
    expect(revoke.lines).toEqual([`${email} app.infinia.doc-tools revoked`])
    // Idempotent revoke.
    const again = captureIo()
    expect(await runCloud(['cloud', 'admin', 'revoke', email, 'app.infinia.doc-tools', '--data-dir', dataDir], {}, again)).toBe(0)

    // Usage refusals: a past --until, --until on revoke, unknown account/package.
    expect(
      await runCloud(['cloud', 'admin', 'grant', email, 'app.infinia.doc-tools', '--until', '2000-01-01T00:00:00Z', '--data-dir', dataDir], {}, captureIo()),
    ).toBe(1)
    expect(await runCloud(['cloud', 'admin', 'revoke', email, 'app.infinia.doc-tools', '--until', '2027-01-01T00:00:00Z', '--data-dir', dataDir], {}, captureIo())).toBe(1)
    expect(await runCloud(['cloud', 'admin', 'grant', 'nobody@example.com', 'app.infinia.doc-tools', '--data-dir', dataDir], {}, captureIo())).toBe(2)
    expect(await runCloud(['cloud', 'admin', 'grant', email, 'app.infinia.missing', '--data-dir', dataDir], {}, captureIo())).toBe(2)
  }, 60_000)
})
