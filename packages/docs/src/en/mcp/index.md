---
title: MCP
audience: plugin-author
order: 1
---

Infinia speaks the Model Context Protocol as a client: you register MCP servers, and their tools appear in every session alongside the built-in tools.

- What a server is and how to register, test and troubleshoot one — [MCP servers](servers).
- How server tools behave inside sessions, and how the two reverse directions (sampling and form elicitation) stay under your control — [Tools, sampling and forms](tools-and-sampling).

Protocol coverage follows the published MCP specification (the 2025-06-18 line for handshakes, tools, sampling and elicitation; the older HTTP+SSE transport from the 2024-11-05 line for `sse`). A server configured as `http` never silently falls back to `sse` or the other way round — you pick the transport, the client uses exactly that one.

Server state changes are broadcast as `mcp.server.updated` events, so every connected interface shows the same connection status without polling.
