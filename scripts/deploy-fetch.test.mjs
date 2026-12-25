// deploy-fetch.test.mjs — the resumable release-asset download of the deploy
// kit (`mirror-releases`): the download VM's line to the release CDN resets
// mid-transfer (2026-12-22), so every asset is fetched with resume, retries
// and a checksum instead of one `gh release download` for the whole release.
// A local server plays the CDN: it honours Range, and cuts the first answer.

import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checksumOf, fetchReleaseAsset, parseChecksums } from './lib/deploy-fetch.mjs'

const BODY = Buffer.alloc(300_000, 7)

/** A CDN that drops the connection after `cut` bytes of its first answer. */
async function startCdn({ cut = 0, status = 200, body = BODY } = {}) {
  const ranges = []
  const server = createServer((request, response) => {
    // No Range header is a fresh transfer (curl sends none for an empty
    // file); a Range request is answered 206, as the release CDN does — curl
    // refuses to resume against a 200.
    const match = /^bytes=(\d+)-$/.exec(String(request.headers.range ?? ''))
    const from = match === null ? 0 : Number(match[1])
    ranges.push(from)
    if (status !== 200) {
      response.writeHead(status)
      response.end()
      return
    }
    const headers = { 'Content-Length': String(body.length - from) }
    if (match !== null) headers['Content-Range'] = `bytes ${String(from)}-${String(body.length - 1)}/${String(body.length)}`
    response.writeHead(match === null ? 200 : 206, headers)
    if (from === 0 && cut > 0) {
      response.write(body.subarray(0, cut), () => response.destroy())
      return
    }
    response.end(body.subarray(from))
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}/asset`,
    ranges,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  }
}

function workDir() {
  return mkdtempSync(join(tmpdir(), 'deploy-fetch-'))
}

test('a transfer that is cut resumes from the bytes already on disk and lands the whole asset', async () => {
  const cdn = await startCdn({ cut: 120_000 })
  const dir = workDir()
  try {
    const out = join(dir, 'asset.bin')
    await fetchReleaseAsset({ url: cdn.url, out, size: BODY.length, token: 't', stallSeconds: 5, attemptSeconds: 20 })
    assert.deepEqual(cdn.ranges, [0, 120_000])
    assert.deepEqual(readFileSync(out), BODY)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await cdn.close()
  }
})

test('a complete file on disk is not asked for again', async () => {
  const cdn = await startCdn()
  const dir = workDir()
  try {
    const out = join(dir, 'asset.bin')
    writeFileSync(out, BODY)
    await fetchReleaseAsset({ url: cdn.url, out, size: BODY.length, token: 't' })
    assert.deepEqual(cdn.ranges, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await cdn.close()
  }
})

test('an answer that keeps failing fails the asset with the status it got', async () => {
  const cdn = await startCdn({ status: 503 })
  const dir = workDir()
  try {
    const out = join(dir, 'asset.bin')
    await assert.rejects(
      fetchReleaseAsset({ url: cdn.url, out, size: BODY.length, token: 't', attempts: 3, stallSeconds: 2, attemptSeconds: 10 }),
      /503/,
    )
    assert.equal(cdn.ranges.length, 3)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await cdn.close()
  }
})

test('the resume token reaches the CDN only, and the octet-stream accept goes along', async () => {
  let seen = null
  const server = createServer((request, response) => {
    seen = request.headers
    response.writeHead(200, { 'Content-Length': String(BODY.length) })
    response.end(BODY)
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const dir = workDir()
  try {
    const { port } = server.address()
    await fetchReleaseAsset({ url: `http://127.0.0.1:${port}/asset`, out: join(dir, 'a'), size: BODY.length, token: 'secret-token' })
    assert.equal(seen.authorization, 'Bearer secret-token')
    assert.equal(seen.accept, 'application/octet-stream')
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await new Promise((resolveClose) => server.close(resolveClose))
  }
})

test('checksums are read from the sha256sum text format and compared by content', async () => {
  const dir = workDir()
  try {
    writeFileSync(join(dir, 'asset.bin'), BODY)
    const text = `${createHash('sha256').update(BODY).digest('hex')}  asset.bin\n${'a'.repeat(64)}  other.bin\n`
    const sums = parseChecksums(text)
    assert.equal(sums.size, 2)
    assert.equal(await checksumOf(join(dir, 'asset.bin')), sums.get('asset.bin'))
    assert.notEqual(await checksumOf(join(dir, 'asset.bin')), sums.get('other.bin'))
    assert.equal(sums.get('missing.bin'), undefined)
    assert.equal(parseChecksums('\uFEFF' + text).get('asset.bin'), sums.get('asset.bin'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a checksum mismatch fails the download instead of shipping a broken installer', async () => {
  const cdn = await startCdn()
  const dir = workDir()
  try {
    const out = join(dir, 'asset.bin')
    await assert.rejects(
      fetchReleaseAsset({ url: cdn.url, out, size: BODY.length, token: 't', expectedSha256: 'b'.repeat(64) }),
      /checksum/i,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await cdn.close()
  }
})
