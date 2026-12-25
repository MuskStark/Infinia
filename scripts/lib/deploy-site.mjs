// deploy-site.mjs — the `site` command of the deployment kit: publishing the
// website to the official server WITHOUT a new image and WITHOUT a container
// restart (deploy/README.md §7).
//
// The cloud container mounts `<host-dir>/site` on the VM at the path the
// image serves the website from, so a publish is an in-place rsync of the
// built bundle into that directory, then the removal of the files that are
// no longer in it. The development repository runs no deploy workflow
// (user decision 2026-12-23): the agent pushes from a checkout with this
// command. Node built-ins, ssh and rsync only — nothing else is installed.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { DeployError, REPO_ROOT, run, say, shellQuote, siteDirectory, siteRsyncArgv, sshOptions, staleSiteFiles } from './deploy-lib.mjs'

/** The built website bundle (`@infinia/v2-website` build output). */
export const SITE_DIST = join(REPO_ROOT, 'packages', 'website', 'dist')

/** How often, and how far apart, a step is retried when the VM's SSH port flaps (ssh exit 255). */
const ATTEMPTS = 10
const RETRY_AFTER_SEC = 15

/**
 * Runs a step again while the connection to the VM is cut (ssh's exit 255 —
 * its port opens and closes; established connections are stable). Both the
 * sync and the prune are idempotent, so a cut is only a delay. Any other
 * failure ends the step at once.
 */
function withRetry(what, step) {
  let last = null
  for (let attempt = 1; ; attempt += 1) {
    last = step()
    if (last.status === 0) return last
    const cut = last.status === 255 || (what === 'rsync' && last.status === 23)
    if (!cut || attempt >= ATTEMPTS) break
    say(`site: ${what} was cut (exit ${String(last.status)}) — again in ${String(RETRY_AFTER_SEC)}s, attempt ${String(attempt + 1)} of ${String(ATTEMPTS)}`)
    // The port stays closed for a minute or two at a time: retries spaced
    // by seconds all land in the same cut.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_AFTER_SEC * 1_000)
  }
  throw new DeployError(`${what} failed with exit code ${String(last?.status ?? '?')}`)
}

/** One remote command over ssh (the kit's own ssh options, connection reuse included). */
function remote(options, command) {
  return () => run('ssh', [...sshOptions(options), options.host, command], { capture: true, timeoutMs: 120_000, fail: false })
}

/** Every file of a directory, as a `/`-separated path relative to it. */
function listFiles(dir, prefix = '') {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(path, `${prefix}${entry.name}/`))
    else out.push(`${prefix}${entry.name}`)
  }
  return out
}

export async function commandSite(options) {
  if (options.host === undefined || options.host === '') throw new DeployError('site needs --host <user@host>')
  // Boolean flags are stored under their dashed name (`--no-build`).
  if (options['no-build'] !== true) {
    run('corepack', ['yarn', 'workspace', '@infinia/v2-website', 'run', 'build'], { capture: false, timeoutMs: 600_000 })
  }
  const index = join(SITE_DIST, 'index.html')
  if (!existsSync(index)) throw new DeployError(`${index} is missing — build the website first`)
  const siteDir = siteDirectory(options)
  withRetry('ssh', remote(options, `mkdir -p ${shellQuote(siteDir)}`))
  // In place: every new file goes over before anything is removed, so the
  // site never shows a page whose assets are missing. (siteRsyncArgv is the
  // whole command line, program name first.)
  const syncArgv = siteRsyncArgv(options, SITE_DIST, siteDir)
  withRetry('rsync', () => run(syncArgv[0], syncArgv.slice(1), { capture: false, timeoutMs: 600_000, fail: false }))
  say(`site: published packages/website/dist to ${options.host}:${siteDir} — the container serves it at once, no restart`)
  // Then the stale files, by name: what is on the VM and no longer in the bundle.
  const listed = withRetry('ssh', remote(options, `cd ${shellQuote(siteDir)} && find . -type f | LC_ALL=C sort`))
  const stale = staleSiteFiles(listFiles(SITE_DIST), String(listed.stdout ?? '').split('\n'))
  if (stale.length > 0) {
    withRetry('ssh', remote(options, `cd ${shellQuote(siteDir)} && rm -f -- ${stale.map(shellQuote).join(' ')} && find . -mindepth 1 -type d -empty -delete`))
    say(`site: removed ${String(stale.length)} stale file(s)`)
  }
  // The proof, in two steps. (1) The file on the VM IS the one published:
  // its sha256 equals the local index.html. (2) The public site serves THAT
  // bundle: a cache-busted GET answers 200 and references the same hashed
  // assets as the local document. The public document itself is never
  // compared byte for byte — the CDN in front of the site injects its own
  // script into every HTML response.
  const remoteHash = withRetry('ssh', remote(options, `sha256sum ${shellQuote(join(siteDir, 'index.html'))} | cut -d ' ' -f 1`))
  const localHash = createHash('sha256').update(readFileSync(index)).digest('hex')
  if (String(remoteHash.stdout ?? '').trim() !== localHash) {
    throw new DeployError('index.html on the VM is not the published one — the sync did not land')
  }
  if (options.publicUrl !== undefined && options.publicUrl !== '') {
    const origin = options.publicUrl.replace(/\/+$/, '')
    const response = await fetch(`${origin}/?deploy-site=${String(Date.now())}`, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new DeployError(`the public site answered ${String(response.status)} after the sync`)
    const served = hashedAssetsOf(await response.text())
    const published = hashedAssetsOf(readFileSync(index, 'utf8'))
    const missing = published.filter((asset) => !served.includes(asset))
    if (missing.length > 0) {
      throw new DeployError(`the public site does not reference ${missing.join(', ')} — the container does not mount the site directory (deploy/README.md §7)`)
    }
    say(`site: ${origin} serves the published bundle (${published.join(', ')})`)
  }
}

/** The hashed asset names a site document references (`assets/index-<hash>.js`…). */
export function hashedAssetsOf(html) {
  return [...new Set(String(html).match(/assets\/[A-Za-z0-9_.-]+\.(?:js|css)/g) ?? [])].sort()
}

