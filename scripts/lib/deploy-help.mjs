// deploy-help.mjs — the usage texts of scripts/deploy-cloud.mjs (the
// deployment kit of deploy/README.md), kept beside the commands they describe
// so every subcommand's --help stays truthful.

/** The subcommands, in help order. */
export const COMMANDS = ['pack', 'push', 'deploy', 'rollback', 'mirror-releases', 'smoke', 'backup', 'down']

/** `command -> help paragraphs`; the empty key is the main usage. */
export const HELP = {
  '': [
    'usage: node scripts/deploy-cloud.mjs <command> [options]',
    '',
    'The official cloud deployment kit (deploy/README.md). Commands:',
    '  pack            tag the built image and write <out>/<image>-<tag>.tar.gz + .sha256',
    '  push            scp the tarball to the VM, verify the checksum, docker load',
    '  deploy          write the host .env (merged, secrets via stdin), compose up,',
    '                  wait for health; on failure roll back to the previous tag',
    '  rollback        restore the previous .env and bring that tag back up',
    '  mirror-releases download the newest PUBLISHED GitHub Release (prereleases',
    '                  included) onto the data volume under its version and',
    '                  rewrite the releases file (no release: no-op)',
    '  smoke           check / , /api/v1/health, /api/v1/store/catalog on the',
    '                  public URL (--public-url) and the host loopback',
    '  backup          tar the data volume to --backup-dir, keep the last --keep',
    '  down            stop the stack (--volumes also removes the data volume)',
    '',
    'Common options:',
    '  --host user@host       run the step on this VM over SSH (omit: local daemon)',
    '  --ssh-port / --ssh-key / --host-dir /opt/infinia',
    '  --image infinia/cloud · --tag <tag> · --wait-sec 120',
    'Local-mode options (no --host): --project infinia-local · --volume ·',
    '  --local-port 24180 (deploy/smoke then target http://127.0.0.1:<port>)',
    '  --bind-address 127.0.0.1 (what the host port binds to: the VM LAN address',
    '  behind a reverse proxy / WAF; 127.0.0.1 behind the tunnel)',
    'deploy values (merged into the host .env; existing keys are kept):',
    '  --origin · --mail · --releases-file · --docs-url · --repository-url ·',
    '  --support-email · --business-email · --trust-proxy · --tunnel-token',
    'smoke: --public-url · backup: --backup-dir + --keep · mirror-releases: --repo',
    '',
    'Every command takes --help. Exit codes: 0 ok · 1 failed · 2 usage.',
  ],
  pack: [
    'usage: pack --tag <tag> [--from <tag>] [--image infinia/cloud] [--out dir]',
    '',
    'Tags the local image (docker tag <image>:<from> <image>:<tag> when --from',
    'is given; otherwise <image>:<tag> must exist already) and writes',
    '<out>/<image>-<tag>.tar.gz (docker save | gzip) plus its sha256 file.',
  ],
  push: [
    'usage: push --host user@host --tag <tag> [--out dir] [--host-dir /opt/infinia]',
    '',
    'Scp the packed tarball and its sha256 to <host-dir>, verify the checksum',
    'there (sha256sum -c), docker load, then delete the tarball from the VM.',
  ],
  deploy: [
    'usage: deploy [--host user@host] --origin <url> [--mail <url|log>] [--tag <tag>]',
    '              [--releases-file /data/releases.json] [--docs-url …] [--tunnel-token …]',
    '',
    'Syncs deploy/docker-compose.yml to <host-dir>, MERGES the provided values',
    'into the existing .env (only image/tag unless a flag is given — origin,',
    'mail and the tunnel token are configured once on the VM and kept), writes',
    'the file over stdin (secrets are never echoed), saves the old .env as',
    '.env.previous, then `docker compose up -d --remove-orphans cloud` and waits',
    'for health. A failed health wait rolls back to the previous tag.',
    'Without --host this targets the local daemon: --origin defaults to',
    'http://127.0.0.1:<--local-port>, --mail to log, and --project/--volume/',
    '--local-port keep the throwaway stack away from everything else.',
  ],
  rollback: [
    'usage: rollback [--host user@host]',
    '',
    'Restores the previous .env (the last deployed tag) and brings the stack',
    'back up, waiting for health. A no-op (exit 0) when no previous file',
    'exists. deploy rolls back automatically on a failed health wait; this is',
    'for failures AFTER deploy (smoke, mirror-releases) — call it from CI or',
    'by hand.',
  ],
  'mirror-releases': [
    'usage: mirror-releases [--host user@host] [--repo owner/name]',
    '                       [--public-url https://www.infinia.fyi]',
    '',
    'Downloads the LATEST GitHub Release assets (gh release download) into',
    '/data/downloads/<version>/ on the data volume, writes the releases file',
    'the cloud reads (--releases-file, default /data/releases.json) and',
    'restarts the cloud service so the download page picks it up.',
    'Platform map: an update-source asset named `releases.json` wins (its',
    'assets values may be URLs or bare filenames); otherwise installer names',
    'are pattern-matched (dmg/zip-mac + arm64, exe/msi, appimage/deb/rpm).',
    'No release at all is a documented no-op, not a failure. Needs gh and',
    'GH_TOKEN (a public repo works with the CI-provided token).',
  ],
  smoke: [
    'usage: smoke [--public-url https://www.infinia.fyi] [--host user@host]',
    '             [--local-port 24180] [--bind-address 127.0.0.1]',
    '',
    'Checks, against the PUBLIC url and against the host bind address:',
    'GET / is the site document · GET /api/v1/health is ok ·',
    'GET /api/v1/store/catalog is a signed envelope (Ed25519).',
    'The host checks run inside the container over SSH with --host; without',
    '--host they run from this machine against',
    'http://<--bind-address>:<--local-port> (a LAN-bound deployment is probed',
    'on its LAN address, not on loopback).',
  ],
  backup: [
    'usage: backup [--backup-dir backups] [--keep 7] [--host user@host]',
    '',
    'Tars the data volume (`docker compose exec -T cloud tar czf - -C /data .`)',
    'to <backup-dir>/infinia-data-<timestamp>.tar.gz, keeps the last --keep',
    'files and prints the size. Run it on the VM (cron, README) or with',
    '--host from anywhere — the file lands where this script runs.',
  ],
  down: [
    'usage: down [--host user@host] [--volumes]',
    '',
    'docker compose down --remove-orphans. Takes the public site offline!',
    '--volumes also DELETES the data volume (keys, accounts, packages,',
    'downloads) — only for throwaway local stacks.',
  ],
}

/** Prints the help of `command` ('' = main usage). */
export function printHelp(command) {
  process.stdout.write(`${(HELP[command] ?? HELP['']).join('\n')}\n`)
}
