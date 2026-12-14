---
title: When something looks wrong
audience: end-user
order: 5
---

## First look: the log viewer

Settings has a log viewer showing the backend log, newest first, filterable by level (debug, info, warn, error). The file behind it is `<dataDir>/logs/infinia.jsonl`; one rotated generation (`.1`) is kept after the file passes 5 MiB. On the desktop you can open the folder directly from the data-directory settings row; details in [Settings and data](../configuration/settings-and-data).

## Is the backend alive?

The backend exposes a health endpoint that needs no token:

```sh
curl http://127.0.0.1:24058/api/v1/health
```

A healthy server answers `{"status":"ok","version":"…"}`. Connection refused means the server process is not running — restart the desktop app, or start it by hand with `infinia serve --web`.

## Common first-week issues

- **Setup wizard reappears** — the provider has no API key stored, or no default model is set. Fix both in [first-time setup](first-setup).
- **Every tool call asks for approval** — that is the read-only sandbox or the `on-request` policy doing its job. See [Approvals and rules](../permissions/approvals-and-rules) to record an always-allow rule for a tool you trust.
- **Workspace actions refuse paths** — the workspace root is not bound, or the path escapes it. Bind a root in the workspace panel; path rules in [Sandbox levels](../permissions/sandbox-levels).
- **MCP server flaps between states** — check the transport fields in [MCP servers](../mcp/servers); the server list keeps the last connection error on each entry.

If the interface itself fails to load in the desktop app, restart it; the shell restarts the backend with it. Browser users can simply reload — the event stream reconnects and replays what it missed.
