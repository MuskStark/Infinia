#!/usr/bin/env node
// cloud-dev.mjs — the one-command integration environment (specs/store R1,
// 〔2026-12-13 补 · 三端联调〕; the user-facing how-to lives in README "Run").
//
//   node scripts/cloud-dev.mjs up [--build]   # website build + cloud container + seed + repo-root .env
//   node scripts/cloud-dev.mjs down           # stop and remove the container, keep the data volume
//
// `up` brings up, in order: the website build, the `infinia/cloud` image
// (built when missing, or always with --build), the `infinia-cloud` container
// on 127.0.0.1:24180 (reused when it already runs with the same origin,
// otherwise removed and recreated on the same named volume), the demo seed,
// and finally the three `INFINIA_CLOUD_*` variables in the repo-root `.env`
// that the CLI entry loads (a variable already set in the real environment
// still wins over the file). The store signing public key is not a secret;
// the seed's stdout may carry a generated account password and is therefore
// never printed.
//
// Exit codes: 0 success · 1 a step failed · 2 usage error / help.

import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = dirname(SCRIPT_DIR)
const IMAGE = 'infinia/cloud'
const CONTAINER = 'infinia-cloud'
const PORT = '24180'
const HOST_PORT = `127.0.0.1:${PORT}`
const ORIGIN = `http://${HOST_PORT}`
const VOLUME = 'infinia-cloud-test-data'
const ENV_FILE = join(REPO_ROOT, '.env')
const HEALTH_URL = `${ORIGIN}/api/v1/health`
// The Dockerfile's ENTRYPOINT fixes `cloud serve --host 0.0.0.0 --data-dir /data
// --web /app/site`; everything after the image name is the deployer's argv.
const RUN_ARGS = ['run', '-d', '--name', CONTAINER, '-p', `${HOST_PORT}:${PORT}`, '-v', `${VOLUME}:/data`, IMAGE, '--origin', ORIGIN, '--mail', 'log']
const CLOUD_IN_CONTAINER = ['node', 'apps/infinia/dist/main.js', 'cloud']

class StepFailed extends Error {}

function step(number, total, message) {
  process.stdout.write(`cloud-dev: [${number}/${total}] ${message}\n`)
}

/** Runs a command; a spawn failure (no docker) and a non-zero exit become StepFailed. */
function runOrDie(file, args, { capture = false, context = file } = {}) {
  const result = spawnSync(file, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  })
  if (result.error) {
    const code = result.error.code ?? result.error.message
    throw new StepFailed(`${context} is not available (${code}); is it installed and on PATH?`)
  }
  if (result.status !== 0) {
    const tail = capture
      ? String(result.stderr ?? '')
          .trim()
          .split('\n')
          .slice(-3)
          .join('; ')
      : ''
    throw new StepFailed(`${context} failed with exit code ${result.status ?? 'signal'}${tail === '' ? '' : `: ${tail}`}`)
  }
  return result
}

/** Docker helpers ------------------------------------------------------------ */

function docker(args, options = {}) {
  return runOrDie('docker', args, { context: `docker ${args[0]}`, ...options })
}

/** The container record, or null when it does not exist. */
function inspectContainer() {
  const result = spawnSync('docker', ['container', 'inspect', CONTAINER], { encoding: 'utf8' })
  if (result.status !== 0) return null
  try {
    return JSON.parse(result.stdout)[0] ?? null
  } catch {
    return null
  }
}

/** True when the container runs with exactly this script's origin/port/volume recipe. */
function matchesRecipe(info) {
  if (info?.State?.Running !== true) return false
  const cmd = info.Config?.Cmd ?? []
  const originIndex = cmd.indexOf('--origin')
  if (originIndex === -1 || cmd[originIndex + 1] !== ORIGIN) return false
  const binding = info.NetworkSettings?.Ports?.[`${PORT}/tcp`]?.[0]
  if (binding?.HostIp !== '127.0.0.1' || binding?.HostPort !== PORT) return false
  return (info.Mounts ?? []).some((mount) => mount.Destination === '/data' && mount.Name === VOLUME)
}

function ensureImage(force) {
  if (!force) {
    const inspect = spawnSync('docker', ['image', 'inspect', IMAGE], { encoding: 'utf8' })
    if (inspect.status === 0) {
      process.stdout.write(`cloud-dev: image ${IMAGE} already exists (pass --build to rebuild)\n`)
      return
    }
    process.stdout.write(`cloud-dev: image ${IMAGE} missing, building it (this downloads base layers once)\n`)
  } else {
    process.stdout.write(`cloud-dev: --build given, rebuilding image ${IMAGE}\n`)
  }
  docker(['build', '-t', IMAGE, '.'])
}

function ensureContainer() {
  const existing = inspectContainer()
  if (existing !== null && matchesRecipe(existing)) {
    process.stdout.write(`cloud-dev: container ${CONTAINER} already runs with origin ${ORIGIN}, reusing it\n`)
    return
  }
  if (existing !== null) {
    const why = existing.State?.Running === true ? 'its recipe differs from this script' : 'it is stopped'
    process.stdout.write(
      `cloud-dev: removing existing container ${CONTAINER} (${why}; the ${VOLUME} volume keeps its data)\n`,
    )
    docker(['rm', '-f', CONTAINER], { capture: true })
  }
  process.stdout.write(`cloud-dev: starting container ${CONTAINER} on ${HOST_PORT}\n`)
  docker(RUN_ARGS, { capture: true })
}

/** Polls the health route until the cloud answers, or fails after the budget. */
async function waitForHealth(totalMs = 90_000) {
  const deadline = Date.now() + totalMs
  process.stdout.write(`cloud-dev: waiting for ${HEALTH_URL}`)
  while (Date.now() < deadline) {
    try {
      const response = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(2000) })
      if (response.ok) {
        process.stdout.write(' ok\n')
        return
      }
    } catch {
      // Not up yet; keep polling.
    }
    process.stdout.write('.')
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new StepFailed(`the cloud service did not answer ${HEALTH_URL} within ${Math.round(totalMs / 1000)}s`)
}

/** Runs the idempotent demo seed; stdout is swallowed (it may print a generated password). */
function seed() {
  process.stdout.write('cloud-dev: seeding demo data (official seed packages; reruns skip existing ones)\n')
  const result = docker(['exec', CONTAINER, ...CLOUD_IN_CONTAINER, 'seed', '--data-dir', '/data'], { capture: true })
  const seeded = result.stdout.split('\n').filter((line) => line.startsWith('seeded ')).length
  process.stdout.write(`cloud-dev: seed ok (${seeded} package(s) newly seeded, existing ones skipped)\n`)
}

/** Reads the store signing public key: one JSON line {keyId, publicKey}. */
function readStoreKey() {
  const result = docker(['exec', CONTAINER, ...CLOUD_IN_CONTAINER, 'keys', 'show', '--data-dir', '/data'], { capture: true })
  for (const line of result.stdout.split('\n').reverse()) {
    try {
      const parsed = JSON.parse(line)
      if (typeof parsed.keyId === 'string' && typeof parsed.publicKey === 'string') return parsed
    } catch {
      // Not the JSON line; keep looking.
    }
  }
  throw new StepFailed('could not read the store signing key (`cloud keys show` printed no {keyId, publicKey} line)')
}

/** `.env` writing ------------------------------------------------------------ */

/** Single-quotes a value for the .env file unless it is plain enough to stay bare. */
function envValue(value) {
  return /^[A-Za-z0-9_./:+-]+$/.test(value) ? value : `'${value}'`
}

/**
 * Replaces only the given keys in the .env file, creating it when absent;
 * every other line (and its position) survives verbatim.
 */
function writeEnvEntries(file, entries) {
  let text = ''
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    // Absent file: start from an empty document.
  }
  const lines = text === '' ? [] : text.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const pending = new Map(entries.map(([key, value]) => [key, `${key}=${envValue(value)}`]))
  const next = []
  for (const line of lines) {
    let handled = false
    for (const key of pending.keys()) {
      if (new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`).test(line)) {
        next.push(pending.get(key))
        pending.delete(key)
        handled = true
        break
      }
    }
    if (!handled) next.push(line)
  }
  for (const rendered of pending.values()) next.push(rendered)
  writeFileSync(file, `${next.join('\n')}\n`)
}

/** Commands ------------------------------------------------------------------ */

async function up(argv) {
  let forceBuild = false
  for (const arg of argv) {
    if (arg === '--build') forceBuild = true
    else usage(`unknown argument ${JSON.stringify(arg)} for up`)
  }
  const total = 6
  step(1, total, 'building the website so the served site matches the source')
  runOrDie('corepack', ['yarn', 'workspace', '@infinia/v2-website', 'run', 'build'], { context: 'the website build' })
  step(2, total, forceBuild ? 'rebuilding the cloud image (--build)' : 'checking the cloud image')
  ensureImage(forceBuild)
  step(3, total, 'checking the cloud container')
  ensureContainer()
  step(4, total, 'waiting for the cloud service health route')
  await waitForHealth()
  step(5, total, 'seeding demo data')
  seed()
  step(6, total, 'writing the store configuration into the repo-root .env')
  const key = readStoreKey()
  writeEnvEntries(ENV_FILE, [
    ['INFINIA_CLOUD_URL', ORIGIN],
    ['INFINIA_CLOUD_STORE_KEY', JSON.stringify({ [key.keyId]: key.publicKey })],
    ['INFINIA_CLOUD_ALLOW_PRIVATE', '1'],
  ])
  process.stdout.write(
    [
      '',
      'Infinia cloud integration environment is up:',
      `  website:   ${ORIGIN}/`,
      `  cloud API: ${ORIGIN}`,
      `  store key: ${key.keyId} (trust table written to the file below)`,
      `  env file:  ${ENV_FILE}`,
      'Start the app as usual — `yarn run start` or your IDE run configuration;',
      'it reads the cloud configuration from the .env above, no further setup needed.',
      '',
    ].join('\n'),
  )
}

function down() {
  const existing = inspectContainer()
  if (existing === null) {
    process.stdout.write(`cloud-dev: container ${CONTAINER} does not exist, nothing to stop\n`)
  } else {
    process.stdout.write(
      `cloud-dev: stopping and removing container ${CONTAINER} (the ${VOLUME} volume and its data are kept)\n`,
    )
    docker(['rm', '-f', CONTAINER], { capture: true })
  }
  process.stdout.write('cloud-dev: the cloud integration environment is down\n')
}

function usage(message) {
  if (message !== undefined) process.stderr.write(`cloud-dev: ${message}\n`)
  process.stderr.write('usage: node scripts/cloud-dev.mjs up [--build] | down\n')
  process.exit(message === undefined ? 0 : 2)
}

const [command, ...rest] = process.argv.slice(2)
try {
  if (command === 'up') await up(rest)
  else if (command === 'down') {
    if (rest.length > 0) usage(`unknown argument ${JSON.stringify(rest[0])} for down`)
    down()
  } else {
    usage(command === undefined || command === '--help' ? undefined : `unknown command ${JSON.stringify(command)}`)
  }
} catch (error) {
  if (error instanceof StepFailed) {
    process.stderr.write(`cloud-dev: ${error.message}\n`)
    process.exit(1)
  }
  throw error
}
