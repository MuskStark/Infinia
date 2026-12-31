// deploy-lib.mjs — helpers of scripts/deploy-cloud.mjs (the deployment kit of
// deploy/README.md): option parsing, process running with timeouts, the ssh /
// scp wrappers, the .env rendering and merging (secrets never printed), the
// health wait, the smoke checks and the release-asset platform mapping.
// Node built-ins only; every network step takes a timeout and fails with a
// one-line cause.

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, closeSync, createReadStream, createWriteStream, openSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

/** A failure with an operator-facing one-line message (exit 1). */
export class DeployError extends Error {}

/** A usage error (exit 2). */
export class UsageError extends Error {}

/** The repository root (two levels above scripts/lib) and the kit's compose file. */
export const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
export const COMPOSE_FILE = join(REPO_ROOT, 'deploy', 'docker-compose.yml')

// --- output -----------------------------------------------------------------

/** `deploy-cloud: <message>` on stdout. */
export function say(message) {
  process.stdout.write(`deploy-cloud: ${message}\n`)
}

/** `deploy-cloud: WARNING <message>` on stderr (unbuffered, survives stdout). */
export function warn(message) {
  process.stderr.write(`deploy-cloud: WARNING ${message}\n`)
}

// --- options ----------------------------------------------------------------

/**
 * Parses `--flag value` / `--flag` / `--no-...` style options against `spec`
 * (`{ flag: { kind: 'string' | 'boolean', default, required, name } }`).
 * Every `--host-dir` flag is also readable as `values.hostDir` (camelCase
 * alias). Unknown flags, missing values and missing required strings are
 * UsageErrors.
 */
export function parseOptions(argv, spec) {
  const values = {}
  for (const [flag, entry] of Object.entries(spec)) {
    values[flag] = entry.default
    const camel = flag.replaceAll(/-(\w)/g, (_match, letter) => letter.toUpperCase())
    if (camel !== flag) values[camel] = entry.default
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) throw new UsageError(`unexpected argument ${JSON.stringify(arg)} (options only, no positionals)`)
    const flag = arg.slice(2)
    const entry = spec[flag]
    if (entry === undefined) throw new UsageError(`unknown option --${flag} (see --help)`)
    if (entry.kind === 'boolean') {
      values[flag] = true
      continue
    }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) throw new UsageError(`--${flag} requires a value`)
    values[flag] = value
    const camel = flag.replaceAll(/-(\w)/g, (_match, letter) => letter.toUpperCase())
    if (camel !== flag) values[camel] = value
    index += 1
  }
  for (const [flag, entry] of Object.entries(spec)) {
    if (entry.required && (values[flag] === undefined || values[flag] === '')) {
      throw new UsageError(`--${flag} is required here${entry.requiredWhy ?? ''}`)
    }
  }
  return values
}

// --- process running ----------------------------------------------------------

/**
 * Runs one command to completion (`timeoutMs` guard, default 60 s). Returns
 * `{ status, stdout, stderr }` with captured output; throws DeployError when
 * the process could not start or `options.fail` (default true) and it exited
 * non-zero. stderr tails are clipped so failures stay one-line readable.
 */
export function run(file, args, options = {}) {
  const { timeoutMs = 60_000, capture = true, fail = true, stdin } = options
  const result = spawnSync(file, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    stdio: [stdin === undefined ? 'ignore' : 'pipe', capture ? 'pipe' : 'inherit', capture ? 'pipe' : 'inherit'],
    input: typeof stdin === 'string' ? stdin : undefined,
  })
  if (result.error !== undefined) {
    const code = result.error.code ?? result.error.message
    throw new DeployError(`${file} could not run (${code}); is it installed and on PATH?`)
  }
  if (fail && result.status !== 0) {
    const tail = String(result.stderr ?? '')
      .trim()
      .split('\n')
      .slice(-3)
      .join('; ')
    const signal = result.signal === null ? '' : ` (signal ${result.signal})`
    throw new DeployError(`${file} ${args[0]} failed with exit code ${result.status ?? '?'}${signal}${tail === '' ? '' : `: ${tail}`}`)
  }
  return result
}

/**
 * Streams one process's stdout into another process's stdin, with a wall
 * clock guard. `source` is `{ file, args }`; `target` is `{ file, args }`
 * plus an optional `stdoutPath` (the target's stdout goes to that file,
 * truncated — how `docker save | gzip > tarball` and the ssh backups work).
 * Both inherit stderr. Resolves when the target exits 0; a non-zero end or
 * the timeout is a DeployError (both children are killed first).
 */
export function pipeProcesses(source, target, { timeoutMs = 300_000 } = {}) {
  return new Promise((resolvePipe, rejectPipe) => {
    const timer = setTimeout(() => rejectPipe(new DeployError(`pipe ${source.file} | ${target.file} timed out after ${String(timeoutMs)} ms`)), timeoutMs)
    const outFd = target.stdoutPath === undefined ? 'inherit' : openSync(target.stdoutPath, 'w')
    const from = spawn(source.file, source.args, { stdio: ['ignore', 'pipe', 'inherit'] })
    const to = spawn(target.file, target.args, { stdio: ['pipe', outFd, 'inherit'] })
    let pending = true
    const settle = (error) => {
      if (!pending) return
      pending = false
      clearTimeout(timer)
      from.kill('SIGTERM')
      to.kill('SIGTERM')
      if (outFd !== 'inherit') closeSync(outFd)
      if (error === undefined) resolvePipe()
      else rejectPipe(error)
    }
    from.on('error', (error) => settle(new DeployError(`${source.file} could not run: ${error.message}`)))
    to.on('error', (error) => settle(new DeployError(`${target.file} could not run: ${error.message}`)))
    from.stdout.pipe(to.stdin)
    from.on('close', (code) => {
      if (code !== 0) settle(new DeployError(`${source.file} exited with code ${String(code)}`))
    })
    to.on('close', (code) => {
      settle(code === 0 ? undefined : new DeployError(`${target.file} exited with code ${String(code)}`))
    })
  })
}

/** Streams a local file (or string) into a spawned command's stdin. */
export function feedStdin(file, args, input, { timeoutMs = 120_000 } = {}) {
  return new Promise((resolveFeed, rejectFeed) => {
    const child = spawn(file, args, { stdio: ['pipe', 'inherit', 'inherit'] })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      rejectFeed(new DeployError(`${file} did not finish within ${String(timeoutMs)} ms`))
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      rejectFeed(new DeployError(`${file} could not run: ${error.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolveFeed()
      else rejectFeed(new DeployError(`${file} exited with code ${String(code)}`))
    })
    if (typeof input === 'string') child.stdin.end(input, 'utf8')
    else pipeline(createReadStream(input), child.stdin).catch(() => child.kill('SIGTERM'))
  })
}

/**
 * Captures a spawned command's stdout into a local file, written with mode
 * `0600` and chmod'd again on success (deploy/README.md 〔2026-12-29 补 ·
 * 安全审查〕): the backup tarball is the whole data volume — account rows and
 * sessions included — so it is never group- or world-readable, whatever the
 * caller's umask.
 */
export function captureToFile(file, args, outPath, { timeoutMs = 600_000 } = {}) {
  return new Promise((resolveCapture, rejectCapture) => {
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'inherit'] })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      rejectCapture(new DeployError(`${file} did not finish within ${String(timeoutMs)} ms`))
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      rejectCapture(new DeployError(`${file} could not run: ${error.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) {
        try {
          chmodSync(outPath, 0o600)
        } catch {
          // A vanished output file surfaces at the caller's next read instead.
        }
        resolveCapture()
      } else rejectCapture(new DeployError(`${file} exited with code ${String(code)}`))
    })
    pipeline(child.stdout, createWriteStream(outPath, { mode: 0o600 })).catch(() => child.kill('SIGTERM'))
  })
}

/** `<hex>  <basename>` in the `sha256sum -c` text format. */
export async function sha256ChecksumFile(path) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  const name = path.split('/').at(-1) ?? path
  return `${hash.digest('hex')}  ${name}\n`
}

/** Human-readable byte size. */
export function humanSize(bytes) {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GiB`
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MiB`
  return `${(bytes / 1024).toFixed(1)} KiB`
}

// --- ssh / scp ----------------------------------------------------------------

/**
 * The ssh option block every connection shares: batch mode (no prompts), and
 * connection multiplexing — the first connection is authenticated once and
 * the following ones of the same deploy reuse it (it lingers ten minutes).
 * The production VM's port flaps on NEW connections while established ones
 * are stable, so a deploy handshakes once instead of once per step. The
 * socket lives in the system temp directory (nothing is left in ~/.ssh).
 */
export function sshOptions(options) {
  const args = [
    '-o',
    'ConnectTimeout=10',
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    'ControlMaster=auto',
    '-o',
    'ControlPath=/tmp/infinia-deploy-%C',
    '-o',
    'ControlPersist=10m',
  ]
  if (options.sshPort !== undefined && options.sshPort !== '22') args.push('-p', options.sshPort)
  if (options.sshKey !== undefined && options.sshKey !== '') args.push('-i', options.sshKey)
  return args
}

// --- website ------------------------------------------------------------------

/** The directory on the VM that the cloud container mounts as its website (`<host-dir>/site`). */
export function siteDirectory(options) {
  return `${String(options.hostDir ?? '/opt/infinia').replace(/\/+$/, '')}/site`
}

/**
 * The rsync command that publishes a built website bundle into the site
 * directory. The sync happens IN PLACE (the container holds a bind mount on
 * that directory: swapping the directory itself would leave it mounting the
 * old one), and nothing about owner, group or modes is copied — the files
 * land readable by the container whoever runs the sync. Nothing is deleted
 * here: the pass only brings files over, so the site never shows a page whose
 * assets are missing; stale files go afterwards, by name (`staleSiteFiles`).
 * (rsync's own `--delete` / `--delete-after` is not used: macOS's built-in
 * openrsync fails both with exit 23.) The remote shell keeps the connection
 * alive and gives up on a dead one — the VM's SSH port flaps.
 */
export function siteRsyncArgv(options, distDir, siteDir) {
  if (options.host === undefined || options.host === '') throw new DeployError('this step needs --host <user@host>')
  const remoteShell = `ssh ${sshOptions(options).join(' ')} -o ServerAliveInterval=5 -o ServerAliveCountMax=3 `
  return [
    'rsync',
    '--recursive',
    '--links',
    '--times',
    // Deletions are never rsync's: the built-in openrsync of macOS tries to
    // remove what the source lacks as soon as the target has extra files, and
    // fails that with exit 23. Stale files go by name afterwards.
    '--max-delete=0',
    '--chmod=Du=rx,Dgo=rx,Fu=r,Fgo=r',
    '--rsh',
    remoteShell,
    `${distDir.replace(/\/+$/, '')}/`,
    `${options.host}:${shellQuote(`${siteDir.replace(/\/+$/, '')}/`)}`,
  ]
}

/**
 * The files that are on the VM but not in the published bundle (relative
 * paths, `/`-separated, no leading `./`) — what a publish removes once every
 * new file is in place.
 */
export function staleSiteFiles(localFiles, remoteFiles) {
  const published = new Set(localFiles.map(normalizeSitePath))
  return remoteFiles.map(normalizeSitePath).filter((path) => path !== '' && !published.has(path)).sort()
}

function normalizeSitePath(path) {
  return String(path).replace(/^\.\//, '').replace(/\\/g, '/')
}

/** Runs one command on the remote host (or throws when no host was given). */
export function runRemote(options, remoteCommand, { timeoutMs = 120_000, fail = true, stdin } = {}) {
  if (options.host === undefined || options.host === '') throw new DeployError('this step needs --host <user@host>')
  return run('ssh', [...sshOptions(options), options.host, remoteCommand], { timeoutMs, fail, stdin })
}

/** scp one local file to `<host>:<remotePath>`. */
export function scpFile(options, localPath, remotePath, { timeoutMs = 300_000 } = {}) {
  if (options.host === undefined || options.host === '') throw new DeployError('this step needs --host <user@host>')
  return run('scp', [...sshOptions(options), '-P', options.sshPort ?? '22', localPath, `${options.host}:${remotePath}`], { timeoutMs })
}

// --- compose on the host --------------------------------------------------------

/** The compose subcommand accepts a string ("up -d cloud") — no quoted spaces. */
const composeArgv = (composeArgs) => (typeof composeArgs === 'string' ? composeArgs.split(' ').filter((part) => part !== '') : composeArgs)

/** `cd <dir> && docker compose …` on the host; compose reads .env from there. */
export function composeRemote(options, composeArgs, { timeoutMs = 300_000, fail = true } = {}) {
  const dir = options.hostDir
  return runRemote(options, `cd ${dir} && docker compose ${composeArgv(composeArgs).join(' ')}`, { timeoutMs, fail })
}

/** The same compose invocation against the LOCAL daemon (no host). */
export function composeLocal(options, composeArgs, { envFile, timeoutMs = 300_000, fail = true } = {}) {
  const args = ['compose', '-p', options.project, '-f', options.composeFile]
  if (envFile !== undefined) args.push('--env-file', envFile)
  return run('docker', [...args, ...composeArgv(composeArgs)], { timeoutMs, fail })
}

// --- health -----------------------------------------------------------------

/** The container-side probe: exit 0 iff the loopback health API says ok. */
export const HEALTH_PROBE = `node -e ${shellQuote(`fetch('http://127.0.0.1:24180/api/v1/health',{signal:AbortSignal.timeout(4000)}).then((r)=>r.json()).then((j)=>{if(j.status!=='ok')process.exit(1)}).catch(()=>process.exit(1))`)}`

/** One local health probe; true when /api/v1/health answers ok. */
export async function healthyLocal(base) {
  try {
    const response = await fetch(`${base}/api/v1/health`, { signal: AbortSignal.timeout(4000) })
    if (!response.ok) return false
    const body = await response.json()
    return body?.status === 'ok'
  } catch {
    return false
  }
}

/**
 * Waits until healthy — locally by polling from here, remotely with ONE ssh
 * session running the poll loop (each poll would otherwise pay a connection).
 * TWO CONSECUTIVE ok probes are required: right after `compose up` the OLD
 * container can still be draining down and answer the first probe (found by
 * the broken-tag deploy drill). Throws DeployError with the container's last
 * log lines after `waitSec`.
 */
export async function waitHealthy(options, { waitSec = 120 } = {}) {
  const deadline = Date.now() + waitSec * 1000
  if (options.host !== undefined && options.host !== '') {
    const rounds = Math.max(1, Math.ceil(waitSec / 4))
    // HEALTH_PROBE is fully shell-quoted, so it can sit in the loop bare.
    const remote = `cd ${options.hostDir} && ok=0; for i in $(seq 1 ${String(rounds)}); do if docker compose exec -T cloud ${HEALTH_PROBE}; then ok=$((ok+1)); else ok=0; fi; if [ $ok -ge 2 ]; then exit 0; fi; sleep 4; done; echo '--- cloud logs ---'; docker compose logs --tail 20 cloud; exit 1`
    const result = runRemote(options, remote, { timeoutMs: waitSec * 1000 + 30_000, fail: false })
    if (result.status === 0) return
    throw new DeployError(`the cloud service did not turn healthy within ${String(waitSec)}s on ${options.host}:\n${String(result.stdout ?? '').trim()}`)
  }
  const base = `http://${options.bindAddress ?? '127.0.0.1'}:${options.localPort}`
  let consecutive = 0
  while (Date.now() < deadline) {
    if (await healthyLocal(base)) {
      consecutive += 1
      if (consecutive >= 2) return
    } else {
      consecutive = 0
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 2000))
  }
  const logs = run('docker', ['compose', '-p', options.project, '-f', options.composeFile, 'logs', '--tail', '20', 'cloud'], { fail: false })
  throw new DeployError(`the cloud service did not turn healthy within ${String(waitSec)}s on ${base}:\n${String(logs.stdout ?? '').trim()}`)
}

// --- smoke -------------------------------------------------------------------

// The smoke probes live in their own module (this file sits at the 500-line cap).
export { smokeFailures, smokeRemote } from './deploy-smoke.mjs'

/** Minimal single-argument shell quoting for remote one-liners. */
export function shellQuote(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`
}

// --- env file -----------------------------------------------------------------

/**
 * Renders the deploy/.env content from `values` (key/value map). Only the
 * UPPER_CASE deployment keys are written (option aliases and any other
 * lowercase keys are skipped). The output goes to the host over stdin only;
 * callers print counts, never content.
 */
export function renderEnv(values) {
  return `${Object.entries(values)
    .filter(([key]) => /^[A-Z][A-Z0-9_]*$/.test(key))
    .map(([key, value]) => `${key}=${value ?? ''}`)
    .join('\n')}\n`
}

/** Parses an env file into a map (ignore blank lines and comments). */
export function parseEnv(text) {
  const map = {}
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    map[trimmed.slice(0, eq)] = trimmed.slice(eq + 1)
  }
  return map
}

// --- release assets -----------------------------------------------------------

/** The platforms the website's release list knows (specs/website「接口」). */
export const SITE_PLATFORMS = ['macos-arm64', 'macos-x64', 'windows-x64', 'windows-arm64', 'linux-x64']

/** Update-metadata names: mirrored but never mapped to a platform. */
const NOT_AN_INSTALLER = /(?:^|\/)(releases\.json|latest[-.].*|.*\.blockmap|.*\.sig|builder.*\.yml|sha256sums.*\.txt)$/i

/**
 * The platform an installer asset name belongs to, or null. Filename-pattern
 * fallback for when the release ships no update-source asset (see README):
 * arm64/aarch64/universal picks the arm build, .dmg/.zip(ma(c|cos|darwin))
 * macOS, .exe/.msi Windows, .AppImage/.deb/.rpm Linux.
 */
export function platformOf(assetName) {
  if (NOT_AN_INSTALLER.test(assetName)) return null
  const name = assetName.toLowerCase()
  const arm = /arm64|aarch64|universal/.test(name)
  if (name.endsWith('.dmg')) return arm ? 'macos-arm64' : 'macos-x64'
  if (/\.(zip)$/.test(name) && /mac|osx|darwin/.test(name)) return arm ? 'macos-arm64' : 'macos-x64'
  if (name.endsWith('.exe') || name.endsWith('.msi')) return arm ? 'windows-arm64' : 'windows-x64'
  if (name.endsWith('.appimage') || name.endsWith('.deb') || name.endsWith('.rpm')) return 'linux-x64'
  return null
}

/** Installer preference within one platform (lower wins). */
function preferenceOf(name) {
  const lower = name.toLowerCase()
  if (lower.endsWith('.dmg')) return 0
  if (lower.endsWith('.exe')) return 0
  if (lower.endsWith('.appimage') || lower.endsWith('.deb')) return 0
  if (lower.endsWith('.zip')) return 1
  if (lower.endsWith('.msi')) return 1
  if (lower.endsWith('.rpm')) return 1
  return 2
}

/**
 * The website release list (specs/website「接口」) from a release's assets:
 * an update-source asset named `releases.json` wins (its `assets` values may
 * be full URLs or bare filenames — filenames are joined onto the download
 * path), otherwise the installers are pattern-matched. Names the downloads
 * route cannot serve (R32's flat-name rule — GitHub itself renames spaces to
 * dots, so this only guards odd local names) are skipped and reported in
 * `unservable` for the caller to warn about.
 */
export function releasesDocument(release, origin) {
  const version = release.version
  const source = release.assets.find((asset) => (asset.split('/').at(-1) ?? '').toLowerCase() === 'releases.json')
  if (source !== undefined) return { source, unservable: [] }
  const assets = {}
  const unservable = []
  for (const platform of SITE_PLATFORMS) {
    const candidates = release.assets.filter((asset) => platformOf(asset) === platform)
    // A universal macOS build runs on Intel Macs too (the filename pattern
    // files it under arm64 only): offer it for macos-x64 behind any
    // Intel-specific installer.
    if (platform === 'macos-x64') {
      candidates.push(
        ...release.assets.filter(
          (asset) => platformOf(asset) === 'macos-arm64' && /universal/.test(asset.toLowerCase()) && !candidates.includes(asset),
        ),
      )
    }
    if (candidates.length === 0) continue
    candidates.sort((left, right) => preferenceOf(left) - preferenceOf(right))
    const chosen = candidates.find((asset) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(asset))
    if (chosen === undefined) {
      unservable.push(candidates[0])
      continue
    }
    assets[platform] = `${origin}/downloads/${version}/${chosen}`
  }
  return { assets, unservable }
}

/** Size of a local file in bytes. */
export function sizeOf(path) {
  return statSync(path).size
}
