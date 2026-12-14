---
title: infinia serve
audience: operator
order: 3
---

`infinia serve` composes and starts the whole backend: HTTP API, event stream, static hosting for the web bundle when present.

## Flags

- `--port <n>` — listen port, integer 1–65535. Default from `INFINIA_PORT`, otherwise 24058.
- `--host <addr>` — bind address. Default `127.0.0.1`; the server is a loopback service by design.
- `--data-dir <dir>` — data directory. Default `$XDG_DATA_HOME/infinia` or `~/.local/share/infinia`.
- `--workspace <dir>` — bind this workspace root at startup. The directory must exist (startup fails otherwise); without the flag the root comes from `INFINIA_WORKSPACE`, and absent both the workspace stays unbound.
- `--web` — also serve the built web bundle. A missing bundle is not an error: the API starts, the web layer just is not there.

`infinia --web` (no subcommand) is shorthand for `infinia serve --web`.

## Environment

`INFINIA_TOKEN` must be set to a non-empty value — the server refuses to start without it (fail-closed; every route except the health check requires it as a bearer token). `INFINIA_CORS_EXTRA_ORIGINS` adds comma-separated exact origins to the browser allow-list. The provider seed variables are described in [Environment variables](../configuration/environment).

## Readiness

Startup is complete when the port answers:

```sh
curl http://127.0.0.1:24058/api/v1/health
```

`{"status":"ok","version":"…"}` means ready. Ctrl-C stops the process cleanly.
