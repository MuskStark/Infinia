// deploy-fetch.mjs — the release-asset download of the deployment kit.
//
// `mirror-releases` used to fetch a whole release with one `gh release
// download`. The download VM's line to the release CDN resets mid-transfer
// (2026-12-22: two runs, cut after three and five minutes), and gh has no
// resume, so every run started 1.6 GB of installers from byte 0 again.
// Every asset is now fetched on its own: resumable (`curl -C -`), retried,
// cut short when the line stalls, and checked against the release's
// SHA256SUMS.txt when it lists the asset.
//
// Plain Node with built-in modules and curl (the download VM has no Yarn).

import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, createReadStream, readFileSync, statSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'

import { DeployError, humanSize, run, say } from './deploy-lib.mjs'

/** `<hex>  <name>` lines of a `sha256sum` text file, as a Map by name. */
export function parseChecksums(text) {
  const sums = new Map()
  for (const line of String(text).split('\n')) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line.replace(/^\uFEFF/, ''))
    if (match !== null) sums.set(match[2], match[1].toLowerCase())
  }
  return sums
}

/** The sha256 hex digest of a file's content. */
export async function checksumOf(path) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

function sizeIfPresent(path) {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

/**
 * Runs curl and resolves `{ status, stderr, signal }`; never throws, and
 * always SIGKILLs a child that ignores SIGTERM past its own deadline.
 */
function curl(args, timeoutMs) {
  return new Promise((resolveCurl) => {
    const child = spawn('curl', args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    let killTimer = null
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (error) => {
      clearTimeout(killTimer)
      resolveCurl({ status: null, stderr: `${error.message}\n`, signal: null })
    })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    }, timeoutMs)
    child.on('close', (status, signal) => {
      clearTimeout(timer)
      if (killTimer !== null) clearTimeout(killTimer)
      resolveCurl({ status, stderr, signal })
    })
  })
}

/**
 * Downloads one release asset to `out` (the asset's API URL:
 * `repos/<owner>/<repo>/releases/assets/<id>`), resuming from the bytes
 * already on disk until the file has `size` bytes. Each attempt is cut when
 * it transfers under 1 KiB/s for `stallSeconds` or runs past
 * `attemptSeconds`; the asset fails after `attempts` cuts with the last
 * curl error. `expectedSha256` (from the release's SHA256SUMS.txt) is
 * verified at the end.
 */
export async function fetchReleaseAsset({
  url,
  out,
  size,
  token,
  expectedSha256,
  attempts = 60,
  stallSeconds = 60,
  attemptSeconds = 1_200,
}) {
  let lastCut = `did not finish in ${String(attempts)} attempts`
  for (let attempt = 1; ; attempt += 1) {
    if (sizeIfPresent(out) === size) break
    if (attempt > attempts) throw new DeployError(`release asset ${out.split('/').at(-1)}: ${lastCut}`)
    const args = [
      '--fail',
      '--location',
      '--silent',
      '--show-error',
      '--continue-at',
      '-',
      '--connect-timeout',
      '20',
      '--speed-limit',
      '1024',
      '--speed-time',
      String(stallSeconds),
      '--max-time',
      String(attemptSeconds),
      '--header',
      'Accept: application/octet-stream',
      '--user-agent',
      'infinia-deploy',
      '--output',
      out,
      url,
    ]
    if (token !== undefined && token !== '') {
      // curl drops the Authorization header when the API's 302 sends it on to
      // the CDN host; the signed URL there carries its own grant.
      args.unshift('--header', `Authorization: Bearer ${token}`)
    }
    const result = await curl(args, (attemptSeconds + 30) * 1_000)
    if (result.status === null) throw new DeployError(`curl could not run: ${result.stderr.trim()}`)
    if (result.status === 0) continue
    const done = sizeIfPresent(out)
    lastCut = `${String(result.stderr ?? '').trim().split('\n').at(-1) ?? ''} after ${String(attempt)} attempts`
    say(`  attempt ${String(attempt)}: cut at ${String(Math.round((done / Math.max(size, 1)) * 100))}% — ${lastCut}`)
  }
  if (expectedSha256 !== undefined && expectedSha256 !== '') {
    const actual = await checksumOf(out)
    if (actual !== expectedSha256) {
      throw new DeployError(`release asset ${out.split('/').at(-1)}: checksum mismatch (expected ${expectedSha256}, got ${actual}) — delete it and mirror again`)
    }
  }
}

/**
 * Fetches every asset of one release (the REST release's `assets` array)
 * into `dir`: the checksum file first, then the rest smallest first, each
 * checked against the checksum file when it lists the asset. The asset's
 * `url` is its API URL; the GitHub token comes from the gh CLI (`GH_TOKEN`
 * in CI), and a public repository works without one.
 */
export async function fetchReleaseAssets(assets, dir) {
  const token = String(run('gh', ['auth', 'token'], { fail: false }).stdout ?? '').trim()
  const checksumFile = assets.find((asset) => /^sha256sums/i.test(String(asset.name)))
  const ordered = [
    ...(checksumFile === undefined ? [] : [checksumFile]),
    ...assets.filter((asset) => asset !== checksumFile).toSorted((a, b) => Number(a.size) - Number(b.size)),
  ]
  const sumsPath = checksumFile === undefined ? undefined : join(dir, String(checksumFile.name))
  for (const asset of ordered) {
    const name = String(asset.name)
    const size = Number(asset.size)
    const expectedSha256 = sumsPath !== undefined && existsSync(sumsPath) ? parseChecksums(readFileSync(sumsPath, 'utf8')).get(name) : undefined
    await fetchReleaseAsset({ url: String(asset.url), out: join(dir, name), size, token, expectedSha256 })
    say(`  ${name} (${humanSize(size)})`)
  }
}
