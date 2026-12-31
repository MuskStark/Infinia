// deploy-commands.mjs — the subcommand implementations of
// scripts/deploy-cloud.mjs (the deployment kit of deploy/README.md), one
// function per command, over the helpers of deploy-lib.mjs. Every step that
// waits for the network or a container AWAITS its promise — a floating one
// would let the process exit mid-flight (found by the backup drill).

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

import {
  COMPOSE_FILE,
  DeployError,
  UsageError,
  composeLocal,
  composeRemote,
  captureToFile,
  feedStdin,
  humanSize,
  parseEnv,
  pipeProcesses,
  platformOf,
  releasesDocument,
  renderEnv,
  run,
  runRemote,
  say,
  scpFile,
  sha256ChecksumFile,
  shellQuote,
  sizeOf,
  sshOptions,
  waitHealthy,
  warn,
} from './deploy-lib.mjs'
import {
  ensurePrivateDir,
  localEnvPath,
  localPreviousEnvPath,
  removeLocalEnvFiles,
  writeSecretFile,
} from './deploy-secrets.mjs'
import { fetchReleaseAssets } from './deploy-fetch.mjs'

const isRemote = (options) => options.host !== undefined && options.host !== ''

/**
 * The download-directory version for a release tag: the tag without its
 * leading `v` (pre-release card, 2026-12-14) — `v0.1.0-preview.1` mirrors to
 * `/data/downloads/0.1.0-preview.1/`, matching the update feed's
 * `https://www.infinia.fyi/downloads/<version>/<file>` URLs and the
 * downloads route's version grammar (specs/website R32).
 */
export function versionOfTag(tag) {
  const text = String(tag)
  return text.startsWith('v') ? text.slice(1) : text
}

/** The tarball path pack wrote for this image+tag. */
function tarballPath(options) {
  const name = `${options.image.replaceAll('/', '_')}-${options.tag}.tar.gz`
  return join(resolve(options.out), name)
}

/**
 * The operator's configured-once env file (deploy/README.md): in the
 * self-hosted model the deploy runs ON the VM in LOCAL mode with
 * `--host-dir /opt/infinia`, so the values that are configured once (mail,
 * docs/support emails, tunnel or bind settings) come from that file, not
 * from CI. Absent on a development machine — the drill defaults apply.
 */
function readOperatorEnv(options) {
  const path = join(options.hostDir, '.env')
  return existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {}
}

/** Creates <host-dir> and syncs the compose file (idempotent, cheap). */
function prepareHostDir(options) {
  runRemote(options, `mkdir -p ${options.hostDir}`, { timeoutMs: 30_000 })
  scpFile(options, COMPOSE_FILE, `${options.hostDir}/docker-compose.yml`)
}

/** Reads the current host .env (empty map when there is none yet). */
function readHostEnv(options) {
  const result = runRemote(options, `cat ${options.hostDir}/.env 2>/dev/null || true`, { fail: false })
  // The remote command cannot fail (an absent file is `|| true`), so a
  // non-zero status is ssh itself — 255 when the connection did not come up.
  // Reading that as "no .env yet" would let a full-flag deploy write an env
  // without the operator's configured secrets.
  if (result.status !== 0) {
    throw new DeployError(`could not read ${options.hostDir}/.env on ${options.host} (ssh exit ${String(result.status ?? '?')}) — nothing was changed`)
  }
  return parseEnv(String(result.stdout ?? ''))
}

/** Merges the provided deploy values into `existing` (an env map). */
function mergeEnvValues(options, existing) {
  const values = { ...existing }
  const set = (key, value) => {
    if (value !== undefined && value !== '') values[key] = value
  }
  set('CLOUD_IMAGE', options.image)
  set('CLOUD_IMAGE_TAG', options.tag)
  set('CLOUD_ORIGIN', options.origin)
  set('CLOUD_MAIL', options.mail)
  set('CLOUD_RELEASES_FILE', options.releasesFile)
  set('CLOUD_DOCS_URL', options.docsUrl)
  set('CLOUD_REPOSITORY_URL', options.repositoryUrl)
  set('CLOUD_SUPPORT_EMAIL', options.supportEmail)
  set('CLOUD_BUSINESS_EMAIL', options.businessEmail)
  set('CLOUD_TRUSTED_PROXIES', options.trustedProxies)
  set('CLOUD_BIND_ADDRESS', options.bindAddress)
  const token = options.tunnelToken ?? process.env.CLOUDFLARE_TUNNEL_TOKEN
  if (token !== undefined && token !== '') values.CLOUDFLARE_TUNNEL_TOKEN = token
  // First-deploy defaults (a merged deploy keeps the operator's values).
  if (values.CLOUD_HOST_PORT === undefined) values.CLOUD_HOST_PORT = '24180'
  if (values.CLOUD_DATA_VOLUME === undefined) values.CLOUD_DATA_VOLUME = 'infinia-data'
  if (values.CLOUD_RELEASES_FILE === undefined || values.CLOUD_RELEASES_FILE === '') values.CLOUD_RELEASES_FILE = '/data/releases.json'
  // The trusted proxies (deploy/README.md 2b, specs/account R4 补): tunnel mode
  // is covered by the pinned compose network; a LAN reverse proxy must name its
  // own address — without the right range every visitor is throttled as one address.
  if (values.CLOUD_TRUSTED_PROXIES === undefined || values.CLOUD_TRUSTED_PROXIES === '') {
    const bind = values.CLOUD_BIND_ADDRESS ?? ''
    if (bind !== '' && bind !== '127.0.0.1' && bind !== '::1') {
      throw new DeployError(
        'reverse-mode deploy (CLOUD_BIND_ADDRESS is a LAN address) needs --trusted-proxies: the IP/CIDR of the proxy whose forwarded headers may name the client (e.g. the WAF\'s address), otherwise the per-address throttles would key every visitor on the proxy address',
      )
    }
    values.CLOUD_TRUSTED_PROXIES = '172.28.0.0/24'
  }
  return values
}

/**
 * Writes the env map — to the host over ssh stdin (never echoed), or to the
 * local temp env file. The local file lands with mode 0600 (deploy/README.md
 * 〔2026-12-29 补 · 安全审查〕): it carries the mail credentials and the
 * tunnel token.
 */
function writeEnv(options, values) {
  const content = renderEnv(values)
  if (isRemote(options)) {
    feedStdin('ssh', [...sshOptions(options), options.host, `cat > ${options.hostDir}/.env`], content, { timeoutMs: 60_000 })
    say(`deploy: wrote ${options.hostDir}/.env (${String(Object.keys(values).length)} keys, over stdin — secrets not echoed)`)
  } else {
    writeSecretFile(localEnvPath(options), content)
    options.envFile = localEnvPath(options)
    say(`deploy: wrote the local env file ${options.envFile} (${String(Object.keys(values).length)} keys, mode 0600)`)
  }
}

/** Saves the current env as the rollback copy (both modes, best effort). */
function savePreviousEnv(options, currentContent) {
  if (isRemote(options)) {
    runRemote(options, `cd ${options.hostDir} && if [ -f .env ]; then cp .env .env.previous; fi`, { timeoutMs: 30_000, fail: false })
    return
  }
  if (currentContent !== undefined) writeSecretFile(localPreviousEnvPath(options), currentContent)
}

function composeUp(options) {
  // --force-recreate: compose compares image REFERENCES, not ids, so a
  // re-pushed tag would otherwise never roll out (found in the pack drill).
  const args = 'up -d --remove-orphans --force-recreate cloud'
  if (isRemote(options)) {
    say(`deploy: docker compose ${args} on ${options.host}`)
    composeRemote(options, args, { timeoutMs: 300_000 })
    return
  }
  say(`deploy: docker compose ${args} (local daemon, project ${options.project})`)
  composeLocal(options, args, { envFile: options.envFile, timeoutMs: 300_000 })
}

/** docker compose exec -T cloud sh -c <command>, as a spawn argv (stdin-capable). */
function composeExecArgv(options, command) {
  if (isRemote(options)) return ['ssh', [...sshOptions(options), options.host, `cd ${options.hostDir} && docker compose exec -T cloud sh -c ${shellQuote(command)}`]]
  const args = ['compose', '-p', options.project, '-f', COMPOSE_FILE]
  if (options.envFile !== undefined) args.push('--env-file', options.envFile)
  return ['docker', [...args, 'exec', '-T', 'cloud', 'sh', '-c', command]]
}

/**
 * The recreate-race guard: `compose up -d` can return while the OLD container
 * is still draining, so health alone proves little. Polls until the RUNNING
 * cloud container reports `imageRef` as its image (or gives up).
 *
 * `compose ps --quiet` prints container ids; each remote command is a fresh
 * ssh session, so the ids are turned into image refs in the SAME command —
 * a second `inspect` in a later session was once handed the image ref as
 * though it were a container id, errored, and every remote deploy rolled
 * back (0.1.0-alpha.2's image booted by hand the whole time).
 */
async function runningImageIs(options, imageRef, { tries = 10, pauseMs = 2000 } = {}) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const ps = isRemote(options)
      ? runRemote(options, `cd ${options.hostDir} && docker compose ps --quiet cloud | xargs -r docker inspect --format '{{.Config.Image}}'`, { fail: false })
      : composeLocal(options, ['ps', '--quiet', 'cloud'], { envFile: options.envFile, fail: false })
    let reported = String(ps.stdout ?? '').trim()
    if (!isRemote(options)) {
      // The local helper's stdout is the container id: resolve it here, in
      // the same daemon (no session boundary to cross).
      const serviceId = reported.split('\n')[0]
      reported = ''
      if (serviceId !== '') {
        const inspect = run('docker', ['inspect', '--format', '{{.Config.Image}}', serviceId], { fail: false })
        reported = String(inspect.stdout ?? '').trim()
      }
    }
    if (reported !== '' && reported.split('\n').every((line) => line === imageRef)) return true
    await new Promise((resolvePause) => setTimeout(resolvePause, pauseMs))
  }
  return false
}

/** The rollback body, shared by `deploy` (auto) and `rollback` (manual/CI). */
export async function rollback(options) {
  if (isRemote(options)) {
    const check = runRemote(options, `test -f ${options.hostDir}/.env.previous`, { fail: false })
    if (check.status !== 0) {
      say('rollback: no previous deployment recorded — leaving the current stack in place')
      return false
    }
    say(`rollback: restoring ${options.hostDir}/.env.previous and bringing that tag back up`)
    runRemote(options, `cd ${options.hostDir} && cp .env.previous .env && docker compose up -d --remove-orphans cloud`, { timeoutMs: 300_000 })
  } else {
    if (!existsSync(localPreviousEnvPath(options)) || options.envFile === undefined) {
      say('rollback: no previous deployment recorded — leaving the current stack in place')
      return false
    }
    say('rollback: restoring the previous local env file')
    writeSecretFile(options.envFile, readFileSync(localPreviousEnvPath(options), 'utf8'))
    composeLocal(options, 'up -d --remove-orphans cloud', { envFile: options.envFile, timeoutMs: 300_000 })
  }
  await waitHealthy(options, { waitSec: Number(options.waitSec) })
  say('rollback: the previous tag is healthy again')
  return true
}

// --- commands ----------------------------------------------------------------------

export async function commandPack(options) {
  const ref = `${options.image}:${options.tag}`
  if (options.tag === undefined) throw new UsageError('pack needs --tag <tag>')
  const exists = run('docker', ['image', 'inspect', ref], { fail: false })
  if (exists.status !== 0) {
    if (options.from === undefined) {
      throw new DeployError(`image ${ref} not found — build it first (docker build -t ${ref} .) or pass --from <tag> to retag`)
    }
    run('docker', ['tag', `${options.image}:${options.from}`, ref])
    say(`pack: tagged ${options.image}:${options.from} -> ${ref}`)
  }
  mkdirSync(options.out, { recursive: true })
  const tarball = tarballPath(options)
  say(`pack: docker save ${ref} | gzip -> ${tarball}`)
  // Awaited: without it the process would exit and kill the children mid-save.
  await pipeProcesses({ file: 'docker', args: ['save', ref] }, { file: 'gzip', args: [], stdoutPath: tarball }, { timeoutMs: 900_000 })
  writeFileSync(`${tarball}.sha256`, await sha256ChecksumFile(tarball))
  say(`pack: ${humanSize(sizeOf(tarball))} tarball, checksum ${tarball}.sha256`)
}

export function commandPush(options) {
  if (options.tag === undefined) throw new UsageError('push needs --tag <tag>')
  const tarball = tarballPath(options)
  if (!existsSync(tarball)) throw new DeployError(`${tarball} is missing — run pack first`)
  prepareHostDir(options)
  const name = tarball.split('/').at(-1)
  say(`push: scp ${name} (+sha256) to ${options.host}:${options.hostDir}`)
  scpFile(options, tarball, `${options.hostDir}/${name}`)
  scpFile(options, `${tarball}.sha256`, `${options.hostDir}/${name}.sha256`)
  say('push: verifying the checksum and loading the image on the VM')
  const result = runRemote(
    options,
    `cd ${options.hostDir} && sha256sum -c ${shellQuote(`${name}.sha256`)} && docker load -i ${shellQuote(name)} && rm ${shellQuote(name)} ${shellQuote(`${name}.sha256`)}`,
    { timeoutMs: 900_000 },
  )
  say(`push: ${String(result.stdout ?? '')
    .trim()
    .split('\n')
    .at(-1)}`)
}

/** The production guards: an origin and a mail service must exist. */
function requireDeployValues(options, values) {
  if (values.CLOUD_ORIGIN === undefined || values.CLOUD_ORIGIN === '') {
    throw new UsageError('no CLOUD_ORIGIN — pass --origin <url> (first deploy) or configure it once on the host')
  }
  if (values.CLOUD_MAIL === undefined || values.CLOUD_MAIL === '') {
    throw new UsageError('no CLOUD_MAIL — the service refuses a non-loopback bind without mail; pass --mail <smtp://…> (or --mail log for a test)')
  }
}

/** Waits for the new image to be live AND healthy; failure rolls back. */
async function waitOrRollBack(options) {
  const imageRef = `${options.image}:${options.tag ?? 'latest'}`
  try {
    say('deploy: confirming the running container is on the new tag')
    if (!(await runningImageIs(options, imageRef))) {
      throw new DeployError(`the running cloud container never reported image ${imageRef}`)
    }
    say(`deploy: waiting up to ${options.waitSec}s for health`)
    await waitHealthy(options, { waitSec: Number(options.waitSec) })
  } catch (error) {
    warn(`deploy failed: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`)
    await rollback(options)
    throw new DeployError(`deploy did not turn healthy; rolled back to the previous tag (${error instanceof Error ? error.message.split('\n')[0] : String(error)})`)
  }
  say(`deploy: healthy — ${imageRef} is serving`)
}

export async function commandDeploy(options) {
  if (isRemote(options)) {
    const values = mergeEnvValues(options, readHostEnv(options))
    requireDeployValues(options, values)
    prepareHostDir(options)
    savePreviousEnv(options)
    writeEnv(options, values)
    composeUp(options)
    await waitOrRollBack(options)
    return
  }
  const previousContent = existsSync(localEnvPath(options)) ? readFileSync(localEnvPath(options), 'utf8') : undefined
  // Local mode merges over the operator's configured-once env (see
  // readOperatorEnv): a self-hosted deploy keeps the production mail/origin
  // settings; a dev drill without that file keeps the log-mail default.
  const operatorEnv = readOperatorEnv(options)
  const values = mergeEnvValues(options, {
    ...operatorEnv,
    CLOUD_ORIGIN: options.origin ?? operatorEnv.CLOUD_ORIGIN ?? `http://127.0.0.1:${options.localPort}`,
    CLOUD_MAIL: options.mail ?? operatorEnv.CLOUD_MAIL ?? 'log',
  })
  requireDeployValues(options, values)
  values.CLOUD_HOST_PORT = options.localPort
  if (values.CLOUD_BIND_ADDRESS === undefined || values.CLOUD_BIND_ADDRESS === '') values.CLOUD_BIND_ADDRESS = '127.0.0.1'
  values.CLOUD_DATA_VOLUME = options.volume
  savePreviousEnv(options, previousContent)
  writeEnv(options, values)
  composeUp(options)
  await waitOrRollBack(options)
  // Only reached when the deploy turned healthy: the temp env files (mail
  // credentials, tunnel token) do not linger in the OS temp directory
  // (deploy/README.md 〔2026-12-29 补 · 安全审查〕). A failed deploy keeps
  // them — the automatic rollback reads the previous-env copy.
  removeLocalEnvFiles(options)
  say('deploy: removed the local temp env files (no secrets left in the temp dir)')
}

export async function commandRollback(options) {
  // A local rollback needs the same env file seam backup/down use (the temp
  // env file and its rollback copy are keyed by project).
  if (!isRemote(options) && options.envFile === undefined && existsSync(localEnvPath(options))) {
    options.envFile = localEnvPath(options)
  }
  await rollback(options)
}

export async function commandMirrorReleases(options) {
  // `gh release view` without a tag answers the LATEST STABLE release
  // (prereleases excluded) — a repository whose only release is a developer
  // preview would look "empty" and never mirror. Resolve the newest PUBLISHED
  // release (prereleases included, drafts excluded) through the API instead.
  const slugPath = options.repo !== undefined ? `repos/${options.repo}` : 'repos/{owner}/{repo}'
  // The list is paged: a draft newer than the last published release must be
  // skipped, never mirrored.
  const list = run('gh', ['api', `${slugPath}/releases?per_page=20`], { fail: false })
  let tagName = null
  if (list.status === 0) {
    const releases = JSON.parse(String(list.stdout))
    const published = Array.isArray(releases) ? releases.filter((release) => release?.draft !== true) : []
    tagName = published.length > 0 ? String(published[0].tag_name) : null
  } else {
    const text = `${String(list.stderr ?? '')}${String(list.stdout ?? '')}`
    if (!/no release|release not found|could not resolve to|not found/i.test(text)) {
      throw new DeployError(`gh api releases failed: ${text.trim().split('\n').at(-1)}`)
    }
  }
  if (tagName === null) {
    say('mirror-releases: the repository has no release yet — documented no-op, skipping')
    return
  }
  // The REST release: every asset with its size and API URL, which the
  // resumable download (deploy-fetch.mjs) fetches one by one.
  const detail = run('gh', ['api', `${slugPath}/releases/tags/${String(tagName)}`])
  const release = JSON.parse(String(detail.stdout))
  // The download directories carry the version WITHOUT the leading `v`
  // (versionOfTag), matching the update feed URLs and the downloads route.
  // REST field names (`tag_name`, `published_at`): the camelCase names read
  // `undefined`, and a releases file with no date is one the cloud refuses
  // to start on (2026-12-25, public site down until it was rewritten).
  const tagNameText = typeof release.tag_name === 'string' ? release.tag_name : ''
  const version = versionOfTag(tagNameText)
  if (!/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new DeployError(`the release's tag '${tagNameText}' does not name a version — nothing was mirrored`)
  }
  const publishedAt = typeof release.published_at === 'string' ? release.published_at : ''
  if (!/^\d{4}-\d{2}-\d{2}T/.test(publishedAt)) {
    throw new DeployError(`the release ${tagNameText} has no publish date — nothing was mirrored`)
  }
  const names = release.assets.map((asset) => String(asset.name))
  say(`mirror-releases: release ${version} (${String(names.length)} assets)`)
  // A local mirror needs the same env file deploy wrote (volume name etc.).
  if (!isRemote(options) && options.envFile === undefined && existsSync(localEnvPath(options))) {
    options.envFile = localEnvPath(options)
  }
  const temp = mkdtempSync(join(tmpdir(), 'infinia-mirror-'))
  try {
    // The download VM's line to the release CDN resets mid-transfer: one
    // `gh release download` for the whole release never finished (2026-12-22),
    // so every asset is fetched on its own, with resume.
    await fetchReleaseAssets(release.assets, temp)
    const origin = options.publicUrl
    const document = releasesDocument({ version, assets: names }, origin)
    let releasesJson
    if (document.source !== undefined) {
      const raw = JSON.parse(readFileSync(join(temp, document.source.split('/').at(-1)), 'utf8'))
      const rawAssets = typeof raw.assets === 'object' && raw.assets !== null ? raw.assets : {}
      let assets = {}
      for (const [platform, value] of Object.entries(rawAssets)) {
        if (typeof value !== 'string' || value === '') continue
        assets[platform] = /^https?:\/\//.test(value) ? value : `${origin}/downloads/${version}/${value.split('/').at(-1)}`
      }
      if (Object.keys(assets).length === 0) {
        // The release's releases.json is the Squirrel.Mac feed (no platform
        // map — it names one macOS zip): derive the site's platform map from
        // the mirrored installer filenames instead, or the download page
        // would list nothing.
        const installers = names.filter((name) => platformOf(name) !== null)
        // `assets` is reassigned here (it stays empty above): declare it with let.
        assets = releasesDocument({ version, assets: installers }, origin).assets ?? {}
      }
      releasesJson = { version: typeof raw.version === 'string' ? raw.version : version, publishedAt, assets }
    } else {
      releasesJson = { version, publishedAt, assets: document.assets }
    }
    say(`mirror-releases: platforms mapped: ${Object.keys(releasesJson.assets).join(', ') || '(none)'}`)
    if (document.unservable !== undefined && document.unservable.length > 0) {
      warn(`mirror-releases: these asset names cannot be served by /downloads (flat names only): ${document.unservable.join(', ')}`)
    }
    if (isRemote(options)) prepareHostDir(options)
    // Assets into the volume: tar | (ssh |) docker compose exec tar.
    const remoteDir = `/data/downloads/${version}`
    const extract = `mkdir -p ${shellQuote(remoteDir)} && tar xzf - -C ${shellQuote(remoteDir)}`
    const [execFile, execArgs] = composeExecArgv(options, extract)
    // COPYFILE_DISABLE: macOS tar would add an AppleDouble `._<name>` beside
    // every file, and those land on the volume next to the installers.
    process.env.COPYFILE_DISABLE = '1'
    await pipeProcesses({ file: 'tar', args: ['czf', '-', '-C', temp, '.'] }, { file: execFile, args: execArgs }, { timeoutMs: 900_000 })
    const [catFile, catArgs] = composeExecArgv(options, `cat > ${options.releasesFile}`)
    await feedStdin(catFile, catArgs, `${JSON.stringify(releasesJson)}\n`, { timeoutMs: 60_000 })
    say(`mirror-releases: mirrored ${String(names.length)} assets into ${remoteDir} and wrote ${options.releasesFile}`)
    if (isRemote(options)) composeRemote(options, 'restart cloud', { timeoutMs: 120_000 })
    else composeLocal(options, 'restart cloud', { envFile: options.envFile, timeoutMs: 120_000 })
    await waitHealthy(options, { waitSec: Number(options.waitSec) })
    say('mirror-releases: the cloud re-read the releases file and is healthy')
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

export async function commandBackup(options) {
  // A local backup needs the same env file deploy wrote (volume name etc.).
  if (!isRemote(options) && options.envFile === undefined && existsSync(localEnvPath(options))) {
    options.envFile = localEnvPath(options)
  }
  const dir = resolve(options.backupDir)
  // 0700: the tarballs hold the whole data volume (accounts, sessions, keys).
  ensurePrivateDir(dir)
  const stamp = new Date().toISOString().replaceAll(':', '-').slice(0, 19)
  const file = join(dir, `infinia-data-${stamp}.tar.gz`)
  say(`backup: tar the data volume -> ${file}`)
  const [tarFile, tarArgs] = composeExecArgv(options, 'tar czf - -C /data .')
  await captureToFile(tarFile, tarArgs, file, { timeoutMs: 900_000 })
  const keep = Number(options.keep)
  const backups = readdirSync(dir)
    .filter((name) => /^infinia-data-.*\.tar\.gz$/.test(name))
    .sort()
    .reverse()
  for (const stale of backups.slice(keep)) {
    unlinkSync(join(dir, stale))
    say(`backup: pruned ${stale}`)
  }
  say(`backup: ${file} (${humanSize(sizeOf(file))}), kept ${String(Math.min(backups.length, keep))} of ${String(backups.length)}`)
}

export function commandDown(options) {
  // Like backup/mirror: a local down needs the env file deploy wrote (the
  // volume's NAME lives there — without it compose prunes the wrong model).
  if (!isRemote(options) && options.envFile === undefined && existsSync(localEnvPath(options))) {
    options.envFile = localEnvPath(options)
  }
  const args = options.volumes === true ? 'down --remove-orphans --volumes' : 'down --remove-orphans'
  if (options.volumes === true) warn('down --volumes DELETES the data volume (keys, accounts, packages, downloads)')
  if (isRemote(options)) {
    warn(`taking the stack on ${options.host} DOWN (the public site goes offline)`)
    composeRemote(options, args, { timeoutMs: 120_000 })
  } else {
    composeLocal(options, args, { envFile: options.envFile, timeoutMs: 120_000 })
  }
  say(`down: stack removed (${options.volumes === true ? 'with' : 'without'} volumes)`)
}
