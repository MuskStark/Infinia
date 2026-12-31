---
title: The infinia cloud commands
audience: operator
order: 6
---

`infinia cloud` deploys the cloud side of Infinia: the account service, the plugin store (catalog, downloads, publisher API) and hosting for the website — one process, one port. It is an operator command, not a plugin tool, and it follows the same output conventions as every other command (see [the command line](index)).

## What runs and what lands on disk

`infinia cloud serve` starts everything at once. In the data directory it keeps:

- `cloud/cloud.sqlite` — accounts, packages, versions, download counts and the audit log;
- `cloud/keys/store-ed25519.json` — the catalog signing key, generated on first start with `0600` permissions;
- `cloud/packages/<package id>/<version>.ipk` — the uploaded package bytes.

Startup prints two lines: the listening address, and the store public key as one JSON line. That key is what client apps must put into their trust table. Readiness:

```sh
curl http://127.0.0.1:24180/api/v1/health
```

From the first moment the service also answers `GET /api/v1/site/config` — the site information the hosted website renders comes from there. Client-facing requests are rate limited per source address: catalog and downloads at most 600 per minute, uploads at most 20 MiB per file, sign-in attempts throttled per address and per address-and-email pair; a throttled request is told how long to wait.

## infinia cloud serve

- `--port <n>` — listen port. Default 24180.
- `--host <addr>` — bind address. Default `127.0.0.1`: the service is loopback-only by design and expects a reverse proxy for anything remote.
- `--data-dir <dir>` — data directory, same default as [serve](serve): `$XDG_DATA_HOME/infinia` or `~/.local/share/infinia`.
- `--origin <url>` — the public address users see, for example `https://infinia.app`. Default `http://127.0.0.1:<port>`. Must be an http/https URL without path, query or fragment — anything else is a usage error (exit code 1). Cookie security follows this origin's scheme.
- `--web <dir>` — host the built website from this directory. A missing directory is not an error; the service starts API-only.
- `--mail <target>` — mail delivery, see [Mail](#mail).
- `--releases <file>` — a JSON file describing the current release (`version`, `publishedAt`, download `assets`); it feeds the website's download page.
- `--docs-url <url>`, `--repository-url <url>`, `--support-email <addr>`, `--business-email <addr>` — site information shown in the website's links and contact addresses.
- `--trusted-proxies <list>` — the proxies whose forwarded headers may name the client, see the next section.
- `--trust-proxy` — the shorthand of earlier revisions for trusting the loopback and private-network proxies; `--trusted-proxies` wins when both are given.

Every flag has an environment-variable default: `INFINIA_CLOUD_PORT`, `INFINIA_CLOUD_DATA_DIR`, `INFINIA_CLOUD_ORIGIN`, `INFINIA_CLOUD_MAIL`, `INFINIA_CLOUD_RELEASES`, `INFINIA_CLOUD_DOCS_URL`, `INFINIA_CLOUD_REPOSITORY_URL`, `INFINIA_CLOUD_SUPPORT_EMAIL`, `INFINIA_CLOUD_BUSINESS_EMAIL` and `INFINIA_CLOUD_TRUSTED_PROXIES`. Flags win over the environment.

## Behind a reverse proxy

Terminate TLS at the proxy, set `--origin` to the public https address, and pass `--trusted-proxies` with the proxy's address or range, for example `--trusted-proxies 10.5.30.5/32`. Rate limiting and the audit trail key on the socket peer unless that peer is one of the listed proxies — only then do `CF-Connecting-IP` and `X-Forwarded-For` name the client (the rightmost entry a trusted proxy appended; a client-planted leftmost entry never wins, and a forged CDN header from any other peer is ignored). Without the list, every request's source address is the proxy itself, so sign-in and catalog rate limits would treat all users as one address. An entry that is not a valid IP or CIDR range is a usage error (exit code 1). The list only changes how the request source is read — cookie security still follows `--origin`'s scheme.

## Mail

- `--mail smtp://user:pass@host:port` — deliver over SMTP.
- `--mail log` — write mails to the log (stderr); the practical choice for development. Accounts still start unverified, and the verification and reset links are in the log.
- unset — no mail at all: email verification and password reset answer that mail is not configured, and new accounts count as verified from registration.

Links inside mails point at the configured public origin, so it must be reachable from users' browsers.

## Seeding, keys and administration

The remaining commands read and write `cloud/cloud.sqlite` directly, without starting a listener. While `serve` runs on the same data directory, they wait up to 5 seconds for the database lock; past that they fail with exit code 2.

- `infinia cloud seed` — ensure an administrator account exists (with the publisher capability enabled) and import packages. Flags: `--data-dir <dir>`; `--packages <dir>` imports every `.ipk` in the directory as a listed package (manifest name and description, category "other"), skipping ones already imported; without `--packages`, three official packages are imported (`app.infinia.git-helper`, `app.infinia.text-tools`, `app.infinia.writing-kit`). `--email <addr>` defaults to `official@infinia.local`; `--password` defaults to a random value printed once. Prints one line per package: `seeded <id>@<version>` or `skipped <id>@<version>`.
- `infinia cloud keys show` — one JSON line, `{"keyId":"k_…","publicKey":"…"}`: the pair clients paste into their [store settings](../plugin-dev/store#store-settings).
- `infinia cloud admin list` — one line per package, all statuses included: `<package id>`, `<status>` (`draft`, `published` or `suspended`), `<owner email>`, `<downloads>`, separated by tabs.
- `infinia cloud admin suspend <id>` and `infinia cloud admin reinstate <id>` — pull a package from the catalog, or return a suspended one to draft. An unknown package is a runtime error, exit code 2.
- `infinia cloud admin grant-admin <email>` — make an account an administrator. An unknown account is a runtime error, exit code 2.
- `infinia cloud audit` — the audit trail, newest first: `<time>`, `<action>`, `<account id or ->`, `<source address or ->`, separated by tabs. It covers sign-ins (successes and failures), registrations, sign-outs, device revocations, authorization decisions, publisher changes and refresh-token replays, among others. `--limit <n>` caps the output — default 50, allowed range 1–1000, out of range is a usage error.

## Hosting the website

Point `--web` at the website build output; the site then shares the origin with the API, so sign-in, app authorization and publishing all work without a second deployment. `--docs-url`, `--repository-url`, `--support-email` and `--business-email` fill the site's footer and contact addresses, and `--releases` feeds its download page — a JSON file shaped like:

```json
{
  "version": "1.2.3",
  "publishedAt": "2026-12-12",
  "assets": { "macos-arm64": "https://infinia.app/downloads/infinia-1.2.3.dmg" }
}
```

For a container deployment: pass the `INFINIA_CLOUD_*` variables instead of flags, keep the data directory on a mounted volume, and put the reverse proxy in front as described above. Client apps on your network then need the three fields of the [cloud service card](../configuration/account#self-hosting-the-cloud-service-card) filled in.

## Exit codes and troubleshooting

All commands share the standard codes (see [Exit codes](exit-codes)):

- **0** — success; Ctrl-C on `serve` also exits cleanly with 0.
- **1** — usage error: an unknown subcommand, an origin carrying a path, query or fragment, or `--limit` outside 1–1000.
- **2** — runtime failure: `suspend`/`reinstate` on an unknown package, `grant-admin` on an unknown account, or the database lock timing out while `serve` is running.

Common first checks: the port is already taken (choose another `--port`); pages or mails point at the wrong address after a move behind a proxy (`--origin` drives both); clients report an invalid signature (their trust table must contain the `keyId` printed at startup — see [the store page's settings](../plugin-dev/store#when-the-store-cannot-connect)).
