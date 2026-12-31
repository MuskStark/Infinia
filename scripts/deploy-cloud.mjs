#!/usr/bin/env node
// deploy-cloud.mjs — the deployment kit of deploy/README.md: pack the built
// cloud image into a checksummed tarball, push it to the VM over SSH (no
// GitHub/GHCR reachability needed there), deploy it as the compose stack's
// cloud service (with automatic rollback to the previous tag on failure),
// mirror the latest GitHub Release's assets onto the data volume (the
// /downloads/<version>/<file> route of specs/website R32), smoke-check the
// public site and the host loopback, and back up the data volume.
//
//   node scripts/deploy-cloud.mjs <command> [options]
//
// Commands: pack · push · deploy · rollback · mirror-releases · smoke ·
// backup · down · site — each takes --help. Since 2026-12-23 no workflow runs
// them: an operator runs the kit from a checkout (deploy/README.md). The implementations live in
// scripts/lib/deploy-commands.mjs, the usage texts in
// scripts/lib/deploy-help.mjs, the mechanics in scripts/lib/deploy-lib.mjs.
//
// Without --host everything targets the LOCAL Docker daemon (deploy uses the
// throwaway --project/--volume/--local-port options, default
// http://127.0.0.1:24180), so the whole kit is dry-runnable on a development
// machine. With --host the same steps run on the VM over SSH (batch mode:
// key auth only, no prompts).
//
// Exit codes: 0 success · 1 a step failed · 2 usage error / --help.

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import { COMPOSE_FILE, REPO_ROOT } from './lib/deploy-lib.mjs'
import {
  commandBackup,
  commandDeploy,
  commandDown,
  commandMirrorReleases,
  commandPack,
  commandPush,
  commandRollback,
} from './lib/deploy-commands.mjs'
import { commandSite } from './lib/deploy-site.mjs'
import { commandSmoke } from './lib/deploy-smoke.mjs'
import { COMMANDS, printHelp } from './lib/deploy-help.mjs'
import { parseOptions, UsageError } from './lib/deploy-lib.mjs'

/** The options every command understands (all optional unless said otherwise). */
const SPEC = {
  host: { kind: 'string' },
  'ssh-port': { kind: 'string', default: '22' },
  'ssh-key': { kind: 'string' },
  'host-dir': { kind: 'string', default: '/opt/infinia' },
  image: { kind: 'string', default: 'infinia/cloud' },
  from: { kind: 'string' },
  tag: { kind: 'string' },
  out: { kind: 'string', default: join(REPO_ROOT, 'deploy', 'dist') },
  origin: { kind: 'string' },
  mail: { kind: 'string' },
  'releases-file': { kind: 'string', default: '/data/releases.json' },
  'docs-url': { kind: 'string' },
  'repository-url': { kind: 'string' },
  'support-email': { kind: 'string' },
  'business-email': { kind: 'string' },
  // No default here: commandDeploy decides per mode — the pinned tunnel
  // compose network when the bind address is loopback, a requirement
  // (--trusted-proxies) behind a LAN reverse proxy. See mergeEnvValues.
  'trusted-proxies': { kind: 'string' },
  'tunnel-token': { kind: 'string' },
  'local-port': { kind: 'string', default: '24180' },
  // No default: a REMOTE deploy merges into the host's .env and must keep the
  // address the operator configured there (the VM's LAN address behind a
  // reverse proxy). The former default wrote 127.0.0.1 over it on every
  // remote deploy and took the public site down (2026-12-25). Local mode
  // applies its own loopback default in commandDeploy.
  'bind-address': { kind: 'string' },
  project: { kind: 'string', default: 'infinia-local' },
  volume: { kind: 'string', default: 'infinia-local-data' },
  'public-url': { kind: 'string', default: 'https://www.infinia.fyi' },
  // The default sits outside the repository so a local drill never drops a tarball into the tree.
  'backup-dir': { kind: 'string', default: join(tmpdir(), 'infinia-backups') },
  keep: { kind: 'string', default: '7' },
  'wait-sec': { kind: 'string', default: '120' },
  repo: { kind: 'string' },
  volumes: { kind: 'boolean' },
  'no-build': { kind: 'boolean' },
}

async function main(argv) {
  const command = argv[0]
  if (command === undefined || command === '--help' || command === '-h') {
    printHelp('')
    return 0
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    if (!COMMANDS.includes(command)) throw new UsageError(`unknown command ${JSON.stringify(command)}`)
    printHelp(command)
    return 0
  }
  if (!COMMANDS.includes(command)) {
    throw new UsageError(`unknown command ${JSON.stringify(command)} (commands: ${COMMANDS.join(', ')})`)
  }
  const options = parseOptions(argv.slice(1), SPEC)
  options.composeFile = COMPOSE_FILE
  const started = Date.now()
  if (command === 'pack') await commandPack(options)
  else if (command === 'push') commandPush(options)
  else if (command === 'deploy') await commandDeploy(options)
  else if (command === 'rollback') await commandRollback(options)
  else if (command === 'mirror-releases') await commandMirrorReleases(options)
  else if (command === 'smoke') await commandSmoke(options)
  else if (command === 'backup') await commandBackup(options)
  else if (command === 'site') await commandSite(options)
  else commandDown(options)
  sayDone(command, started)
  return 0
}

/** `deploy-cloud: <command>: done in <n>s` on stdout. */
function sayDone(command, started) {
  process.stdout.write(`deploy-cloud: ${command}: done in ${String(Math.round((Date.now() - started) / 1000))}s\n`)
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error) => {
    if (error instanceof UsageError) {
      process.stderr.write(`deploy-cloud: ${error.message}\ndeploy-cloud: run with --help for usage\n`)
      process.exit(2)
    }
    process.stderr.write(`deploy-cloud: FAILED: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  },
)
