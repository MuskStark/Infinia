---
title: Settings and data
audience: operator
order: 3
---

## The settings document

Settings live in one document with four groups, read with `GET /api/v1/settings` and patched with `PATCH /api/v1/settings`:

- `appearance` — theme (system/light/dark), interface language, font size. Deep-merged on patch.
- `chat` — `defaultModelId` and `defaultSandbox`. Deep-merged on patch.
- `client` — a scratch group owned by the web interface (open tabs, pending data-directory choice). Replaced wholesale on patch; the server never interprets its contents.
- `system` — read-only runtime facts: `dataDir` and `version`. Attempting to patch it is rejected.

Unknown group names are rejected with a per-field error, so typos cannot silently create settings.

## The data directory

`system.dataDir` is where everything durable lives: the session database, uploads, workflow runs, snapshots for rollback, `logs/infinia.jsonl`, user skills and the plugin dev registry. The default location is `$XDG_DATA_HOME/infinia` or `~/.local/share/infinia`. The desktop app can reveal the folder in the OS file manager.

Moving the directory is a deliberate operation: pick a new folder in settings, confirm, and the choice is parked as pending until you restart the app. Nothing moves by itself — copy or move the old directory first, then restart, and the server picks it up.

## Token usage

The usage page shows real token consumption aggregated from the session logs: per day (input, output and completed turns) and per model, optionally restricted with `from`/`to` UTC dates via `GET /api/v1/usage`. Usage counts what was actually sent upstream — turns you later rewind stay counted. With no history the page shows an empty state instead of numbers.
