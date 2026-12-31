// `infinia cloud serve` behaviours beyond E17 (card R10.20): the --port 0
// actual-port line, --trust-proxy's X-Forwarded-For rate limiting, the log
// mailer, the HSTS split between an https and an http origin, and --web
// static hosting.
import { createServer } from 'node:net'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { captureIo } from './test-io.js'
import { runCloud } from './cloud.js'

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

async function waitFor(probe: () => boolean, deadlineMs = 10_000): Promise<void> {
  const deadline = Date.now() + deadlineMs
  while (!probe()) {
    if (Date.now() > deadline) throw new Error('condition not reached in time')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** Starts `cloud serve` on a free port; `stop()` interrupts it like Ctrl-C. */
async function startServe(extraFlags: string[]): Promise<{ url: string; stop: () => Promise<number> }> {
  const port = await freePort()
  const dataDir = join(tmp, `serve-${String(port)}`)
  const io = captureIo()
  const done = runCloud(['cloud', 'serve', '--port', String(port), '--data-dir', dataDir, ...extraFlags], {}, io)
  await waitFor(() => io.lines.length >= 2)
  return { url: `http://127.0.0.1:${String(port)}`, stop: () => stopServe(done) }
}

async function stopServe(done: Promise<number>): Promise<number> {
  process.kill(process.pid, 'SIGINT')
  return await done
}

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-cloud-serve-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('cloud serve — unverified accounts on a remote bind (〔2026-12-13 补 · 代码审查〕, specs/account R13 补)', () => {
  it('refuses a non-loopback bind without mail unless --allow-unverified is given', async () => {
    const dataDir = join(tmp, 'refused')
    const io = captureIo()
    // A refused usage error surfaces as exit code 1 with the message on stderr.
    expect(await runCloud(['cloud', 'serve', '--port', '0', '--host', '0.0.0.0', '--data-dir', dataDir], {}, io)).toBe(1)
    expect(io.errors.join('\n')).toMatch(/--allow-unverified/)
    // Nothing was started: the refusal happens before the listener.
    expect(io.lines).toEqual([])
  })

  it('starts with --allow-unverified; sign-up accounts stay unverified and enrolment stays closed', async () => {
    const port = await freePort()
    const dataDir = join(tmp, `unverified-${String(port)}`)
    const io = captureIo()
    const done = runCloud(
      ['cloud', 'serve', '--port', String(port), '--host', '0.0.0.0', '--allow-unverified', '--data-dir', dataDir],
      {},
      io,
    )
    await waitFor(() => io.lines.length >= 2)
    try {
      const url = `http://127.0.0.1:${String(port)}`
      const signedUp = await fetch(`${url}/api/v1/auth/sign-up`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: url },
        body: JSON.stringify({ email: 'a@b.co', password: 'correct horse' }),
      })
      expect(signedUp.status).toBe(201)
      const created = (await signedUp.json()) as { account?: { emailVerified?: boolean }; emailVerified?: boolean }
      expect((created.account ?? created).emailVerified).toBe(false)
      const cookie = (signedUp.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
      const enrolled = await fetch(`${url}/api/v1/account/publisher`, {
        method: 'POST',
        headers: { cookie, origin: url },
      })
      expect(enrolled.status).toBe(422)
      expect(((await enrolled.json()) as { error: { code: string } }).error.code).toBe('UNPROCESSABLE_EMAIL_UNVERIFIED')
      // The operator is told what the deployment does.
      expect(io.lines.some((line) => line.includes('--allow-unverified'))).toBe(true)
    } finally {
      process.kill(process.pid, 'SIGINT')
      expect(await done).toBe(0)
    }
  }, 30_000)

  it('keeps the loopback development behaviour: no flag needed, sign-up auto-verifies', async () => {
    const { url, stop } = await startServe([])
    try {
      const signedUp = await fetch(`${url}/api/v1/auth/sign-up`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: url },
        body: JSON.stringify({ email: 'loop@example.com', password: 'correct horse' }),
      })
      expect(signedUp.status).toBe(201)
      const account = (await signedUp.json()) as { account?: { emailVerified?: boolean }; emailVerified?: boolean }
      expect((account.account ?? account).emailVerified).toBe(true)
    } finally {
      expect(await stop()).toBe(0)
    }
  }, 30_000)
})

describe('cloud serve — extra behaviours', () => {
  it('--port 0 prints the actually bound port and the API answers there', async () => {
    const dataDir = join(tmp, 'zero')
    const io = captureIo()
    const done = runCloud(['cloud', 'serve', '--port', '0', '--data-dir', dataDir], {}, io)
    await waitFor(() => io.lines.length >= 2)
    const printed = io.lines[0] ?? ''
    expect(printed).toMatch(/^infinia cloud: listening on http:\/\/127\.0\.0\.1:\d+$/)
    const port = Number((printed.match(/:(\d+)$/) ?? [])[1])
    expect(port).toBeGreaterThan(0)
    const health = await fetch(`http://127.0.0.1:${String(port)}/api/v1/health`)
    expect(health.status).toBe(200)
    expect(await stopServe(done)).toBe(0)
  }, 30_000)

  it('--trust-proxy: the X-Forwarded-For address drives the sign-in failure throttle', async () => {
    const { url, stop } = await startServe(['--trust-proxy'])
    // A known account for the "correct password" attempts.
    const signedUp = await fetch(`${url}/api/v1/auth/sign-up`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url, 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ email: 'me@example.com', password: 'correct horse' }),
    })
    expect(signedUp.status).toBe(201)
    for (let attempt = 0; attempt < 5; attempt++) {
      const failed = await fetch(`${url}/api/v1/auth/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({ email: 'me@example.com', password: 'wrong password' }),
      })
      expect(failed.status).toBe(400)
    }
    // Sixth attempt, correct password, same X-Forwarded-For: throttled.
    const throttled = await fetch(`${url}/api/v1/auth/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ email: 'me@example.com', password: 'correct horse' }),
    })
    expect(throttled.status).toBe(429)
    // A different forwarded address is a different throttle key: 200.
    const other = await fetch(`${url}/api/v1/auth/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
      body: JSON.stringify({ email: 'me@example.com', password: 'correct horse' }),
    })
    expect(other.status).toBe(200)
    expect(await stop()).toBe(0)
  }, 60_000)

  it('--trusted-proxies 127.0.0.0/8: the explicit list drives the throttle like the shorthand', async () => {
    const { url, stop } = await startServe(['--trusted-proxies', '127.0.0.0/8'])
    const signedUp = await fetch(`${url}/api/v1/auth/sign-up`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url, 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ email: 'me@example.com', password: 'correct horse' }),
    })
    expect(signedUp.status).toBe(201)
    for (let attempt = 0; attempt < 5; attempt++) {
      const failed = await fetch(`${url}/api/v1/auth/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({ email: 'me@example.com', password: 'wrong password' }),
      })
      expect(failed.status).toBe(400)
    }
    const throttled = await fetch(`${url}/api/v1/auth/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ email: 'me@example.com', password: 'correct horse' }),
    })
    expect(throttled.status).toBe(429)
    expect(await stop()).toBe(0)
  }, 60_000)

  it('--trusted-proxies with an invalid entry is a usage error with the English message (specs/account E24)', async () => {
    const dataDir = join(tmp, 'invalid-proxies')
    const io = captureIo()
    expect(
      await runCloud(['cloud', 'serve', '--port', '0', '--trusted-proxies', '10.0.0.0/8, nope', '--data-dir', dataDir], {}, io),
    ).toBe(1)
    expect(io.errors.join('\n')).toMatch(/nope/)
    expect(io.errors.join('\n')).toMatch(/INFINIA_CLOUD_TRUSTED_PROXIES/)
    expect(io.lines).toEqual([])
  })

  it('--mail log writes the verification mail into the log (stderr)', async () => {
    const { url, stop } = await startServe(['--mail', 'log'])
    const written: string[] = []
    const original = process.stderr.write.bind(process.stderr)
    process.stderr.write = ((line: string | Uint8Array) => {
      written.push(String(line))
      return true
    }) as typeof process.stderr.write
    try {
      const signedUp = await fetch(`${url}/api/v1/auth/sign-up`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: url },
        body: JSON.stringify({ email: 'a@b.co', password: 'correct horse' }),
      })
      expect(signedUp.status).toBe(201)
      // Accounts start unverified under a configured mailer, and the site only
      // offers「验证邮箱」while it sees mail as configured: under the log mailer
      // that must hold, or there is no way left to verify at all.
      const site = (await (await fetch(`${url}/api/v1/site/config`)).json()) as { mailConfigured: boolean }
      expect(site.mailConfigured).toBe(true)
      const cookie = (signedUp.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
      const requested = await fetch(`${url}/api/v1/auth/verification/request`, {
        method: 'POST',
        headers: { cookie, origin: url },
      })
      expect(requested.status).toBe(202)
    } finally {
      process.stderr.write = original
    }
    const mailLine = written.find((line) => line.includes('a@b.co') && line.includes('/auth/verify?token='))
    expect(mailLine).toBeDefined()
    expect(await stop()).toBe(0)
  }, 60_000)

  it('--origin https… sends HSTS; an http origin does not', async () => {
    const secure = await startServe(['--origin', 'https://infinia.example'])
    const secureHealth = await fetch(`${secure.url}/api/v1/health`)
    expect(secureHealth.headers.get('strict-transport-security')).toContain('max-age=')
    expect(await secure.stop()).toBe(0)

    const plain = await startServe([])
    const plainHealth = await fetch(`${plain.url}/api/v1/health`)
    expect(plainHealth.headers.get('strict-transport-security')).toBeNull()
    expect(await plain.stop()).toBe(0)
  }, 60_000)

  it('--web serves the site document from the given directory (/store falls back to index.html)', async () => {
    const site = join(tmp, 'site')
    mkdirSync(site, { recursive: true })
    writeFileSync(join(site, 'index.html'), '<!doctype html><html><body>site</body></html>')
    const { url, stop } = await startServe(['--web', site])
    const page = await fetch(`${url}/store`)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    expect(await page.text()).toContain('site')
    const health = await fetch(`${url}/api/v1/health`)
    expect(health.status).toBe(200)
    expect(await stop()).toBe(0)
  }, 30_000)

  it('--web with a missing directory still serves the API (no error)', async () => {
    const { url, stop } = await startServe(['--web', join(tmp, 'not-built')])
    const health = await fetch(`${url}/api/v1/health`)
    expect(health.status).toBe(200)
    expect(await stop()).toBe(0)
  }, 30_000)

  it('--web given relative to the working directory serves the site too', async () => {
    const site = join(tmp, 'site-relative')
    mkdirSync(site, { recursive: true })
    writeFileSync(join(site, 'index.html'), '<!doctype html><html><body>relative site</body></html>')
    // An operator writes `--web packages/website/dist`; the static file server only
    // takes an absolute root, so the command resolves the path itself.
    const { url, stop } = await startServe(['--web', relative(process.cwd(), site)])
    const page = await fetch(`${url}/download`)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('relative site')
    expect(await stop()).toBe(0)
  }, 30_000)
})
