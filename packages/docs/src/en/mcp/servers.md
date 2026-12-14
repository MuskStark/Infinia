---
title: MCP servers
audience: plugin-author
order: 2
---

## Registering a server

Add a server in the extension settings or with `POST /api/v1/mcp/servers`. The required fields depend on the transport:

- `stdio` — a `command` (an executable, or a `.mjs`/`.js`/`.cjs` file) plus optional `args` and `env`. The process is started directly, not through a shell.
- `http` — a `url` (Streamable HTTP endpoint).
- `sse` — a `url` (legacy HTTP+SSE endpoint).

Optional `headers` apply to the two HTTP transports. New servers start enabled and connect on first use; disabling one disconnects it immediately and cleanly (stdio children get the standard shutdown sequence, then a hard stop).

## Connection lifecycle

Each server holds at most one standing connection, shared by all sessions. Status is one of `disconnected`, `connecting`, `connected`, `failed`; the last error is kept on the record so failures are visible where you configure. Reconnects use a backoff schedule instead of busy-looping. **Test** performs a one-shot probe — it never disturbs the standing connection — and always answers with ok/failure rather than an HTTP error.

## Listing and calling tools

`GET /api/v1/mcp/servers/:id/tools` lists what the server currently exposes. From an interface you can also call a tool directly, outside any conversation; such a direct call belongs to no session and refuses sampling or form requests for the duration, as described on the next page.
