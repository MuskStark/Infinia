# Deploying the official Infinia cloud and publishing releases

This directory is the whole deployment kit for `https://www.infinia.fyi` —
the website, the account portal, the plugin store API and the release
downloads, running as ONE Docker service on a VM on YOUR local network,
exposed to the internet only through a Cloudflare Tunnel (or a LAN reverse
proxy). Nothing else is public: no open ports, no GitHub reachability
required on the VM, no reverse proxy of our own.

```
internet ── Cloudflare ── cloudflared (container) ── http://cloud:24180 (compose network)
                │                                          │
                └─ https://www.infinia.fyi          cloud container (binds the VM's
                                                    configured address; all state in
                                                    the named volume)
```

## 0. The two-repository model

| Repository | Visibility | Role |
|---|---|---|
| `MuskStark/Infinia-Dev` | private | where development happens: publish official store packages, **rehearse release builds**. It deploys nothing (2026-12-23) — deploys are pushed by hand with the kit |
| `MuskStark/Infinia` | public | the release repository: users get the source, the GitHub Release and the installers from here |

Development happens in the dev repository. A release is **promoted** to the
public repository by `.github/workflows/promote-release.yml` (fast-forward of
`main` + the release tag, via the `RELEASE_REPO_DEPLOY_KEY` deploy key — never
forced). The public repository's own `release-desktop.yml` then builds the
installers and publishes the GitHub Release there; `mirror-downloads.yml` in
the public repository mirrors the assets onto the VM so downloads come from
`https://www.infinia.fyi/downloads/<version>/<file>`.

In the dev repository a pushed tag is a **full rehearsal**: everything except
creating the Release runs (`release-desktop.yml`'s publish job requires
`github.event.repository.private == false`).

The pieces:

| File | Role |
|---|---|
| `docker-compose.yml` | the two services (`cloud`, `cloudflared`) and the data volume |
| `.env.example` | every variable, explained — copy to `.env` and fill in |
| `README.md` | this guide |

The commands live in `scripts/deploy-cloud.mjs` (run from the repo):

```
node scripts/deploy-cloud.mjs <site|pack|push|deploy|rollback|mirror-releases|smoke|backup|down> --help
```

**No workflow deploys anything any more (2026-12-23).** `.github/workflows/deploy-cloud.yml`
is gone from the development repository and `DEPLOY_ENABLED` with it: the
agent (or an operator) runs these commands from a checkout and pushes to the
VM over SSH. Nothing is installed for it — the kit is plain Node with the
built-in `ssh`, `rsync` and `docker`. Without `--host` the commands target
your LOCAL Docker daemon (throwaway project/volume/port), so the flow can be
rehearsed before touching the VM.

**The website is published on its own (section 6):** the cloud container
mounts `<host-dir>/site` from the VM, and `node scripts/deploy-cloud.mjs
site --host <user@host> --public-url https://www.infinia.fyi` builds the
website and syncs it there — no image, no restart. The image-changing
commands (`pack`, `push`, `deploy`) are for a change to the cloud SERVICE
itself and are run by hand when one is needed.

---

## 1. Create the VM

You need any machine that can run Docker and stays on 24/7. Recommended:
**Ubuntu Server 24.04 LTS**, 2 vCPU / 4 GB RAM / 40 GB disk, in a hypervisor
on your local network.

1. Install Ubuntu Server 24.04. During install, create the unprivileged user
   the runner will use (e.g. `jack`) — **do not run the runner as root**.
2. Give it a **fixed LAN address** — either a DHCP reservation in your
   router (recommended: e.g. `192.168.1.20` for `infinia-cloud.lan`) or a
   static address in the installer. The VM must not change address, or CI
   and the tunnel lose it. Note the address: it is the cloud's
   `CLOUD_BIND_ADDRESS` (section 4) and GitHub variable `DEPLOY_BIND_ADDRESS`
   (section 5).
3. Update and install Docker from Docker's own apt repository (the Ubuntu
   `docker.io` package is old and lacks the compose plugin), plus git and
   the GitHub CLI (`gh`, needed by `mirror-releases`; the tarball comes from
   github.com, which the VM can reach):

```sh
sudo apt update && sudo apt -y upgrade
sudo apt -y install openssh-server ca-certificates curl gnupg git
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
sudo apt -y install docker-ce docker-ce-cli containerd docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"   # log out and back in for this to apply
```

4. Check: `docker compose version` prints a v2 version; `gh --version` works.

**China note (Docker Hub).** A host that cannot reach Docker Hub pulls the
tunnel image from a mirror instead — set
`CLOUDFLARED_IMAGE=docker.m.daocloud.io/cloudflare/cloudflared:latest` in
`deploy/.env` before the first `docker compose pull`. The cloud image itself
needs no pull: CI ships it as a tarball. If you ever BUILD the cloud image on
a Docker-Hub-less host, reroute the base image through a mirror that carries
it:

```sh
docker buildx build --load -t infinia/cloud:try \
  --build-context node:22-bookworm-slim=docker-image://public.ecr.aws/docker/library/node:22-bookworm-slim \
  .
```

(GitHub-hosted runners reach Docker Hub and never need this; the self-hosted
path never builds.)

## 2. Install the self-hosted runner on the VM

GitHub-hosted runners cannot reach the private network, and Cloudflare
answers GitHub datacenter IPs with a managed challenge — so everything that
talks to the VM or to `https://www.infinia.fyi` runs on a runner installed
ON the VM, as the unprivileged user, with the official `actions/runner`
binary.

1. As the runner user (NOT root), in `/opt/infinia`:

```sh
sudo mkdir -p /opt/infinia && sudo chown "$USER":"$USER" /opt/infinia
mkdir -p /opt/infinia/runner && cd /opt/infinia/runner
# take the latest linux-x64 tarball URL from
# https://github.com/actions/runner/releases (github.com is reachable)
curl -o runner.tar.gz -L https://github.com/actions/runner/releases/download/v2.<ver>/actions-runner-linux-x64-2.<ver>.tar.gz
tar xzf runner.tar.gz
```

2. On GitHub (dev repository): Settings → Actions → Runners → New self-hosted
   runner → follow its configure command, but answer the labels prompt with

   ```
   self-hosted,infinia-cloud
   ```

   The jobs in `store-publish.yml` select
   `runs-on: [self-hosted, infinia-cloud]` — those two labels exactly.
3. **A second runner for the public release repository.** A runner belongs to
   one repository, and `mirror-downloads.yml` runs in the PUBLIC one: install
   a second runner on the same VM, in its own directory (e.g.
   `/opt/infinia/runner-public`), as the same unprivileged user, registering
   it under `MuskStark/Infinia` (Settings → Actions → Runners → New
   self-hosted runner) with the same labels `self-hosted,infinia-cloud`. It
   needs the same docker access and the same `.env` as the first one.

3. The runner user needs **docker access through group membership** (already
   granted by the `usermod -aG docker` in section 1) and **no sudo**: the
   jobs never run `sudo` or `apt`.

4. **Node:** the jobs need Node 26 for the deploy kit scripts. They use
   `actions/setup-node`, which first looks in the runner's tool cache and
   otherwise downloads the runtime from nodejs.org once (the VM can reach
   nodejs.org; it is then cached under `/opt/infinia/runner/_work/_tool`).
   Nothing in these jobs runs `yarn install` — the deploy kit is plain Node
   with built-in modules only, and everything built (the image, the CLI)
   arrives as an artifact or inside the production image.

5. Install the runner as a service so it survives reboots: the configure
   command's last line prints a `./svc.sh install` one-liner (it still runs
   as the unprivileged user; it needs sudo once — do it by hand, now, from
   your admin account).

6. Check: the runner shows **Idle** in Settings → Actions → Runners.

### 2a. A minimal VM and no root: what the runner still needs

The official Ubuntu Server image is too thin for the jobs. When the deploy
user has no `sudo`, provide the pieces in the runner's own directory (this is
exactly how the production VM is set up):

```bash
# Node needs libatomic, which the minimal image lacks.
mkdir -p /opt/infinia/lib && cd "$(mktemp -d)" && apt-get download libatomic1 \
  && dpkg -x libatomic1_*.deb . && find . -name 'libatomic.so*' -exec cp -a {} /opt/infinia/lib/ \; && cd / && rm -rf "$OLDPWD"
# The release mirroring step uses the GitHub CLI.
mkdir -p /opt/infinia/bin && cd /opt/infinia/bin \
  && curl -fsSL -o gh.tgz https://github.com/cli/cli/releases/download/v2.107.0/gh_2.107.0_linux_amd64.tar.gz \
  && tar xzf gh.tgz && cp gh_*/bin/gh . && rm -rf gh.tgz gh_*
```

Then tell the runner about both through the `.env` file in the runner
directory (read when the runner starts; restart it after editing):

```
LD_LIBRARY_PATH=/opt/infinia/lib
PATH=/opt/infinia/bin:/opt/infinia/lib:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
```

Keep the runner alive with a small loop and a crontab entry instead of a
system service (`runner/keepalive.sh` beside the runner binary):

```sh
#!/bin/sh
cd "$(dirname "$0")"
while true; do ./run.sh >> runner.log 2>&1; sleep 10; done
```

```bash
(crontab -l 2>/dev/null; echo '@reboot sleep 20 && /opt/infinia/runner/keepalive.sh >/dev/null 2>&1 &') | crontab -
nohup /opt/infinia/runner/keepalive.sh >/dev/null 2>&1 &
```

## 2b. Exposing the service: tunnel or reverse proxy

Two supported ways to put the cloud on the internet; pick one.

* **Tunnel (default).** A Cloudflare Tunnel connects out to Cloudflare; the
  cloud port binds to the VM's loopback (`CLOUD_BIND_ADDRESS=127.0.0.1`) and
  nothing is open on the LAN. Needs a tunnel token (section 3). Start the
  tunnel service with `docker compose --profile tunnel up -d`. The compose
  network is pinned to `172.28.0.0/24` (`CLOUD_NETWORK_SUBNET`) and the cloud
  trusts exactly that range (`CLOUD_TRUSTED_PROXIES`, default in the compose
  file): only the tunnel connector's forwarded headers can name the client,
  and it carries the visitor address Cloudflare saw. Change
  `CLOUD_NETWORK_SUBNET` and `CLOUD_TRUSTED_PROXIES` together.
* **Reverse proxy / WAF on the LAN** (e.g. SafeLine behind a Cloudflare-proxied
  hostname). Set `CLOUD_BIND_ADDRESS` to the VM's own LAN address, leave the
  tunnel profile off, and point the proxy at `http://<VM LAN address>:24180`.
  Set `CLOUD_TRUSTED_PROXIES` to the proxy's own address/range (e.g.
  `10.5.30.5/32`) — the deploy kit refuses a reverse-mode deploy without it,
  because with no trusted range every visitor would be throttled and audited
  as one address (the proxy's). `CLOUD_ORIGIN` must be the public origin the
  proxy serves, and the proxy must overwrite or append `X-Forwarded-For` (a
  client-supplied entry must never survive as the rightmost one it forwards).
  When there is no Cloudflare edge in front of the proxy, the proxy must also
  strip `CF-Connecting-IP` from client requests — only the edge can set that
  header honestly. The health-check path is `/`. The kit CANNOT restrict the
  host port to the proxy alone: only the proxy's address should be able to
  reach it, so restrict it in the VM firewall (the bind address must never be
  `0.0.0.0`). This is how the official deployment runs (`www.infinia.fyi` →
  SafeLine → `10.5.30.100:24180`, `CLOUD_TRUSTED_PROXIES=10.5.30.5/32`).

The former `CLOUD_TRUST_PROXY=1` switch is gone: trusting forwarded headers
without a trusted peer list let any requester rotate its identity per request
(security audit record `packages/server:client-ip-header-rate-limit-key`,
〔2026-12-30 补 · 安全审查〕). A leftover `CLOUD_TRUST_PROXY` in an old `.env`
is ignored by the compose file; `infinia cloud serve --trust-proxy` still
works as the shorthand for the loopback + private-network ranges.

## 3. Create the Cloudflare Tunnel (for someone who has never used Cloudflare)

A Cloudflare Tunnel is an outbound connection FROM your VM to Cloudflare:
Cloudflare accepts the world's HTTPS traffic for `www.infinia.fyi` and pipes
it through the tunnel to `cloudflared` running beside the service. No port
forwarding, no public VM address, no TLS certificates to manage.

Prerequisite: the domain `infinia.fyi` is in your Cloudflare account
(Add a site → follow the nameserver steps).

1. In the Cloudflare dashboard (one.dash.cloudflare.com) choose your account
   → **Networks** → **Tunnels** → **Create a tunnel**.
2. Pick **Cloudflared** → name it e.g. `infinia-cloud` → Save.
3. Under "Install and run a connector" choose **Docker**, and you get a
   one-line command containing a long `eyJ...` string — that string is the
   **tunnel token** (it identifies the tunnel; treat it like a password).
   You do NOT run that command line — the compose stack runs `cloudflared`
   for you. Paste the token into the VM's `.env` (section 4) as
   `CLOUDFLARE_TUNNEL_TOKEN=eyJ...`.
4. On the **Public hostname** page add a route:
   * Subdomain `www`, Domain `infinia.fyi`
   * Service: `HTTP`, URL `cloud:24180`
   (`cloud` is the compose service name — the tunnel reaches it through the
   compose network, not through a published port.)
5. Save. The tunnel shows "Healthy" once the VM's cloudflared connects
   (section 4).

**QUIC note:** `cloudflared` speaks QUIC (UDP 443) to Cloudflare by default.
Many networks in China block UDP 443 — the tunnel then flaps or dies. If
you see that, pin the fallback transport: edit `docker-compose.yml` on the
VM, changing `command: tunnel --no-autoupdate run` to
`command: tunnel --no-autoupdate --protocol http2 run`, then
`docker compose up -d`. (cloudflared also falls back to HTTP/2 by itself on
newer versions, but pinning it removes the flapping entirely.)

## 4. First boot on the VM (manual, once)

```sh
# on YOUR machine: copy the compose file and the env example over
scp deploy/docker-compose.yml deploy/.env.example <runner-user>@<vm-address>:/opt/infinia/
```

On the VM, create `/opt/infinia/.env` (copy from `.env.example`) and fill in:

* `CLOUD_ORIGIN=https://www.infinia.fyi` — REQUIRED. The one public origin;
  cookies, mail links and the catalog URLs are built from it and the
  cookie-authenticated writes check it.
* `CLOUD_MAIL=smtp://user:pass@mail.example.com:587` — REQUIRED for
  production (verification / password-reset mail). `log` is for tests only:
  with `log` the service starts but mail lands in the container log and
  sign-up accounts stay unverified.
* `CLOUD_MAIL_FROM=noreply@example.com` — the sender address. Unset it reads
  as `noreply@<smtp host>`, which most mail services refuse to send from.
* `CLOUD_BIND_ADDRESS` — `127.0.0.1` for the tunnel setup, the VM's LAN
  address for the reverse-proxy setup. The deploy workflow passes
  `--bind-address` (from `DEPLOY_BIND_ADDRESS`) on top of this file; this
  file's value wins when the variable is empty.
* `CLOUD_TRUSTED_PROXIES` — the proxy ranges forwarded headers may come from
  (section 2b): the default `172.28.0.0/24` covers the pinned tunnel network;
  behind a LAN reverse proxy set that proxy's address (e.g. `10.5.30.5/32`).
* `CLOUDFLARE_TUNNEL_TOKEN=eyJ...` — REQUIRED for the tunnel service.
* Everything else can stay as the example has it.

Make the file readable by the runner user (`chown`/`chmod 600` to that
user): CI reads it to merge the configured-once values into every deploy.

Then bring the stack up:

```sh
cd /opt/infinia && docker compose up -d --remove-orphans
docker compose ps                     # cloud healthy, cloudflared running
curl -s http://127.0.0.1:24180/api/v1/health   # {"status":"ok",...}
```

**Production data must start EMPTY** — do NOT run `infinia cloud seed`
here; the seed is the local demo fixture and would put a demo account and
demo packages on the public store. The store's signing key is created on
first boot; look at it and immediately back it up:

```sh
docker compose exec cloud node apps/infinia/dist/main.js cloud keys show --data-dir /data
# {"keyId":"k_…","publicKey":"…"}   — the public store key (not a secret)
# Copy /data/cloud/keys/store-ed25519.json OUT of the volume NOW — it is the
# ONLY copy of the private signing key:
docker compose exec cloud cat /data/cloud/keys/store-ed25519.json > store-ed25519.key.json
chmod 600 store-ed25519.key.json     # keep this file offline, e.g. in your password manager
```

(`cloud keys show` prints the public key — the value that later goes into
`apps/infinia/src/compose/cloud-defaults.ts`, see section 8.)

Verify the tunnel end-to-end: `curl -s https://www.infinia.fyi/api/v1/health`.

## 5. GitHub configuration (dev repository: MuskStark/Infinia-Dev)

Settings → Secrets and variables → Actions:

**Variables** (plain configuration, not secret):

| Name | What | Example |
|---|---|---|
| `RELEASE_REPO` | the public release repository `promote-release` pushes to | `MuskStark/Infinia` |
| `DEPLOY_BIND_ADDRESS` | the VM LAN address the cloud port binds (empty = let `/opt/infinia/.env` decide). Also set on the public repository, for `mirror-downloads.yml` | `10.5.30.100` |
| `STORE_PUBLISH_ENABLED` | `true` ONLY here: this repository publishes official store packages to the production cloud | `true` |
| Workflow `store-publish.yml` | 〔2026-12-29 补 · 安全审查〕 the self-hosted `dry-run`/`publish` jobs moved out of `store-official.yml` into this workflow, which has **no `pull_request` trigger** (push to main + manual dispatch only). A PR runs its own copy of a workflow file, so an `if:` inside a PR-triggered workflow cannot keep PR code off the production runner; this split can. (GitHub environment required reviewers would be the other gate, but that rule needs a paid plan.) | — |

On the PUBLIC release repository (`MuskStark/Infinia`), for
`mirror-downloads.yml`:

| Name | What | Example |
|---|---|---|
| `MIRROR_ENABLED` | `true` ONLY there: the release repository mirrors its own installers onto the VM; a copy of the workflow anywhere else never queues for the VM | `true` |
| `DEPLOY_BIND_ADDRESS` | the same value as in the dev repository | `10.5.30.100` |

**Secrets:**

| Name | What | Where to get it |
|---|---|---|
| `RELEASE_REPO_DEPLOY_KEY` | PRIVATE half of an SSH key that can push to the PUBLIC repository (a fine-grained deploy key on `MuskStark/Infinia` with read/write Contents) | `ssh-keygen -t ed25519 -f infinia-promote_ed25519`; put the `.pub` half on the public repo (Settings → Deploy keys, allow write) |
| `OFFICIAL_PUBLISHER_EMAIL` | the official publisher's portal account (sign-in used by `store-official.mjs publish`) | create it once on https://www.infinia.fyi, verify it, keep it as the "official publisher" |
| `OFFICIAL_PUBLISHER_PASSWORD` | that account's password | same account |

No Cloudflare secret in GitHub: the tunnel token lives only in the VM's
`.env`. No GHCR, no registry: an image travels as a checksummed tarball
pushed over SSH. No SSH secret in GitHub either: deploys are run by hand
from a machine that holds the VM key.

## 6. Publishing: the website by itself, the cloud service by hand

Nothing here runs from GitHub Actions (see the top of this guide).

### 6a. The website — every change

The cloud container mounts `/opt/infinia/site` (on the VM) at `/app/site`,
the path the image serves the website from (`docker-compose.yml`, the
`./site:/app/site:ro` line, 2026-12-23). The image's own copy is shadowed,
so the website is whatever is in that directory:

```sh
node scripts/deploy-cloud.mjs site --host <runner-user>@<vm-address> --public-url https://www.infinia.fyi
```

It builds `@infinia/v2-website` (`--no-build` skips that), syncs
`packages/website/dist` into the directory IN PLACE — a bind mount follows
the directory itself, so it is never swapped — and only then removes the
files that are no longer in the bundle. The running container serves the new
bundle at once: nothing is rebuilt, nothing restarts, the API is not
disturbed. With `--public-url` it then fetches the site document and
compares it with the published `index.html` (sha256). The VM's SSH port
flaps, so every step is retried on a cut connection. Stale files are removed
by name because macOS's built-in `openrsync` fails rsync's own `--delete`.

A fresh VM needs the directory before the first `up`: `mkdir -p
/opt/infinia/site` and publish a bundle (or the image's own: `docker cp
<container>:/app/site/. /opt/infinia/site/`), otherwise the site answers 404
— the API is not affected.

### 6b. The cloud service — by hand, when the service itself changes

```sh
docker buildx build --platform linux/amd64 --load -t infinia/cloud:<tag> .
node scripts/deploy-cloud.mjs pack   --tag <tag>
node scripts/deploy-cloud.mjs push   --host <runner-user>@<vm-address> --tag <tag>
node scripts/deploy-cloud.mjs deploy --host <runner-user>@<vm-address> --tag <tag> --origin https://www.infinia.fyi
node scripts/deploy-cloud.mjs smoke  --host <runner-user>@<vm-address> --public-url https://www.infinia.fyi
```

`deploy` syncs `deploy/docker-compose.yml` to the VM, merges the tag into
`.env`, runs `compose up -d` and waits for health; a failed health wait
triggers `rollback` itself, and `deploy-cloud.mjs rollback --host …` puts
the previous tag back by hand (the old image stays on the VM). Mirroring the
release installers is not part of a deploy: it runs in the public repository
(section 9).

〔2026-12-29 补 · 安全审查〕**Secret files are private.** The host `.env`
(and its rollback copy) carries the mail credentials and the tunnel token:
the kit writes both with mode `0600` (also tightening a file an older kit
created world-readable), and the local-mode temp env files are deleted when
a deploy turns healthy — secrets do not linger in the OS temp directory.
The `backup` command creates the backup directory `0700` and each data
tarball `0600`, since the volume dump contains account rows and sessions.
Remote mode keeps the equivalent on the VM (`chmod 600 /opt/infinia/.env`
is part of the operator's one-time setup there).

Rehearse the identical steps locally (no VM needed):

```sh
docker build -t infinia/cloud:try .
node scripts/deploy-cloud.mjs pack --tag try
node scripts/deploy-cloud.mjs deploy --tag try --project infinia-try --volume infinia-try-data --local-port 24321
node scripts/deploy-cloud.mjs smoke --project infinia-try --local-port 24321 --public-url http://127.0.0.1:24321
node scripts/deploy-cloud.mjs down --project infinia-try --volumes
```

## 7. The release procedure, step by step

Version grammar (specs/desktop 〔2026-12-14 补 · 预发布版本〕): stable
releases are tags `v<major>.<minor>.<patch>`; developer previews are
`v<major>.<minor>.<patch>-preview.<n>` (the first release is
`v0.1.0-preview.1`). `packages/desktop/package.json`'s `version` must equal
the tag without the leading `v` — **bumping it is the release commit's job**.

1. **Bump the version.** Edit `packages/desktop/package.json`'s `version`
   (e.g. `0.1.0` → `0.1.0-preview.1`), and write the hand-written release
   notes file `release-notes/v<version>.md` (banner line + what's in the
   preview + known limitations — see `release-notes/v0.1.0-preview.1.md`).
   Commit as `release: prepare <version>`.
2. **Tag.** `git tag v<version>` and push the tag to the DEV repository.
   A tag run there is the full rehearsal: version gate → commit gate →
   notes → typecheck/tests → three-platform unsigned builds → update feed —
   but NO GitHub Release (that job requires the public repository). Fix
   anything red before promoting.
3. **Promote.** Actions → **Promote release** → input the tag. First run it
   with `dry_run` (default): it verifies the tag's grammar, that its commit
   is on `main`, that `RELEASE_REPO` is set, and prints what would be
   pushed. Then run it with `dry_run=false`: it fast-forwards the public
   repository's `main` and pushes the tag — no force anywhere; if the public
   `main` is missing or diverged it refuses (the very first synchronisation
   is done by hand: push the initial commit to the empty public repository
   once, from your machine, before the first promotion).
4. **The public repository publishes.** The pushed tag starts
   `release-desktop.yml` THERE, which builds the macOS/Windows/Linux
   installers, generates the Squirrel.Mac feed + SHA256SUMS and creates the
   GitHub Release: previews as `--prerelease` titled
   `Infinia v0.1.0-preview.1 — Developer Preview 1` (body starts with the
   Developer Preview banner), stable releases titled `Infinia v0.1.0`.
5. **Mirror the downloads — automatic.** The published Release starts
   `mirror-downloads.yml` in the PUBLIC repository: the VM's runner downloads
   the release, mirrors it into the data volume, rewrites the download
   page's release list, and smoke-checks that every asset answers 200 at
   `https://www.infinia.fyi/downloads/<version>/<file>`. To mirror again by
   hand: Actions → **mirror-downloads** (public repository) → Run workflow.
   It needs the public repository's own runner on the VM (section 2, step 3).
6. **Check.** `https://www.infinia.fyi/releases` lists the release with its
   installers; the desktop app on `0.1.0-preview.1` sees
   `0.1.0-preview.2`/`0.1.0` when they come (never the reverse — specs/desktop
   的预览推送规则); a stable user is never offered a preview.

## 8. After the production cloud exists: wire the clients to it

Only ONCE the production cloud from section 4 is running (and not before —
the values come from that deployment), fill in
`apps/infinia/src/compose/cloud-defaults.ts`:

* `OFFICIAL_CLOUD_URL = 'https://www.infinia.fyi'`
* `OFFICIAL_STORE_KEY = '{"<keyId>":"<publicKey>"}'` — the JSON line
  `cloud keys show` printed (the trust table clients verify the catalog
  signature against)
* `OFFICIAL_ALLOW_PRIVATE = false` stays `false`.

## 8b. Official store packages

`store/official/` is the single source of the official packages
(specs/store R28). `store-official.yml` verifies them on a GitHub-hosted
runner (no network; pull requests too). `store-publish.yml` — push to main or
manual dispatch only, never a pull request — then plans (`--dry-run`) and publishes ON the VM's
runner, inside the RUNNING production image — its `/repo` already carries
the built CLI and the production dependency closure; only `store/` and
`scripts/` are mounted from the checkout. The publish goes through the same
publisher API any third party uses, with the `OFFICIAL_PUBLISHER_*`
secrets; a package version that is not newer than the shelf is a failure —
never a downgrade or an overwrite.

## 9. Releases and downloads (mirror mechanics)

`deploy-cloud.mjs mirror-releases` (run by `mirror-downloads.yml` in the
public release repository, on that repository's own runner on the VM) picks
the newest PUBLISHED release of that repository (prereleases included — `gh
release view` alone would
skip a repository whose only release is a preview), strips the tag's
leading `v`, downloads its assets and copies them onto the data volume at
`/data/downloads/<version>/` (e.g. `/data/downloads/0.1.0-preview.1/`),
matching the update feed's URLs and the `/downloads/<version>/<file>`
route. The assets are downloaded ONE BY ONE (`scripts/lib/deploy-fetch.mjs`):
the VM's line to the release CDN resets mid-transfer, and one `gh release
download` of the whole release never finished (2026-12-22) — each asset now
resumes from the bytes already on disk, an attempt that transfers under
1 KiB/s for a minute or runs past 20 minutes is cut and resumed (up to 60
times), and an asset the release's `SHA256SUMS.txt` lists is checked against
it (a mismatch fails the mirror: delete the file and mirror again). It rewrites `/data/releases.json` — the platform → installer map the
download page renders; if the release carries an update-source asset named
`releases.json` its platform map wins, otherwise installer filenames are
matched by pattern (`arm64`/`.dmg`/`.exe`/`.AppImage`…). The cloud
container is restarted so it re-reads the file. With no release yet the
step is a documented no-op.

## 10. Backups

The whole state (keys, accounts, packages, downloads, the releases file)
lives in ONE Docker volume. On the VM, cron it daily:

```cron
15 3 * * * cd /opt/infinia && node /opt/infinia/backup.mjs >> /opt/infinia/backup.log 2>&1
```

with `/opt/infinia/backup.mjs`:

```js
import { spawnSync } from 'node:child_process'
const stamp = new Date().toISOString().replaceAll(':', '-').slice(0, 19)
const r = spawnSync('sh', ['-c', `cd /opt/infinia && docker compose exec -T cloud tar czf - -C /data . > /opt/infinia/backups/infinia-data-${stamp}.tar.gz`], { stdio: 'inherit' })
process.exit(r.status ?? 1)
```

(or simply run the script from a repo checkout:
`node scripts/deploy-cloud.mjs backup --backup-dir /opt/infinia/backups --keep 7`.)
Keep the signing key (section 4) backed up OFFLINE too — it is not in the
volume backup's threat model if the VM itself is lost.

**Restore** (deliberately manual, deliberately destructive — check twice):

```sh
cd /opt/infinia && docker compose stop cloud
docker run --rm -v infinia-data:/target -v /opt/infinia/backups:/backup alpine \
  sh -c 'rm -rf /target/* && tar xzf /backup/infinia-data-<timestamp>.tar.gz -C /target'
docker compose start cloud
# wait for health: docker compose exec cloud node -e "fetch('http://127.0.0.1:24180/api/v1/health').then(r=>r.json()).then(j=>console.log(j))"
```

## 11. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Tunnel "unhealthy" / flapping in the Cloudflare dashboard | the network blocks QUIC (UDP 443) | pin HTTP/2: `command: tunnel --no-autoupdate --protocol http2 run` (section 3) |
| `https://www.infinia.fyi` answers 502 from Cloudflare | cloudflared is up but the cloud service is down or not healthy | `docker compose ps` on the VM; `docker compose logs cloud`; `deploy-cloud.mjs rollback` if a deploy just failed |
| Login (cookie) writes fail with an origin/CSRF error | `CLOUD_ORIGIN` in the VM's `.env` does not match the host you browse | set `CLOUD_ORIGIN=https://www.infinia.fyi` exactly, then `docker compose up -d cloud` |
| Downloads 404 although a release exists | `mirror-releases` has not run since the release (run **mirror-downloads** in the public repository), or the platform map came out empty | check the mirror step's "platforms mapped" line; verify the release has the usual installer filenames |
| `store-official.yml` dry-run answers 403 "Just a moment" | something ran against `https://www.infinia.fyi` from a GitHub-hosted runner | nothing that touches the public site may run on ubuntu-latest; keep `dry-run`/`publish` on `[self-hosted, infinia-cloud]` (verified 2026-12-14) |
| `setup-node` hangs on the VM | nodejs.org unreachable at that moment | it is a one-time download into the runner's tool cache; retry, or copy a tool cache from a connected machine |
| Deploy says "did not turn healthy" | the previous image stays; rollback already ran | read the cloud logs the failure printed; fix the cause; re-run the deploy |
| `deploy` fails with "no CLOUD_ORIGIN" or mail guard | the runner user cannot read `/opt/infinia/.env` | `chown` the file to the runner user, `chmod 600` |
| Mirror says "no release yet" | the public repository has no published release | publish the release first (section 7, step 4); mirror only reads PUBLISHED releases |
| Runner offline in GitHub | the runner service died with the VM | `cd /opt/infinia/runner && ./svc.sh status`; reboot fixes most cases |

## 12. What this kit deliberately does NOT do

* No automatic restore — restores are manual (section 10), on purpose.
* No GHCR, no registry: the image moves as a checksummed tarball in the Actions cache,
  loaded on the VM.
* No SSH from CI to the VM, and no SSH secrets: the deploy runs on the
  runner installed ON the VM.
* No Cloudflare API calls from CI or the VM: the tunnel token is configured
  once, by hand, on the VM (section 3).
* No seed in production: the public store starts empty (section 4).
* No releases created in the dev repository: a tag run there is a rehearsal
  (section 0); only the public repository's release job creates the Release.
