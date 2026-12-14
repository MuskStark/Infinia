---
title: Environment variables
audience: operator
order: 4
---

Environment variables cover the small fail-closed core plus one convenience seed. Everything else is stored configuration.

- `INFINIA_TOKEN` — **required**. The bearer token for the HTTP API; empty or missing refuses to start. This is the only hard requirement.
- `INFINIA_PORT` — default listen port, overridden by `--port`. Must be an integer in 1–65535.
- `INFINIA_CORS_EXTRA_ORIGINS` — comma-separated exact origins allowed to call the API from a browser, on top of the loopback defaults.
- `INFINIA_WORKSPACE` — workspace root used when `--workspace` is absent. Must exist; otherwise the workspace stays unbound.

First-boot provider seed (applied only while the provider store is empty):

- `INFINIA_PROVIDER_TYPE` — one of `openai-compatible`, `anthropic`, `gemini`.
- `INFINIA_API_KEY` — required when the type is set.
- `INFINIA_MODEL` — required when the type is set; also written to the default model.
- `INFINIA_BASE_URL` — optional custom endpoint for the seeded provider.

The CLI flags with the same effect are documented under [serve](../cli/serve). Every route except `GET /api/v1/health` requires the bearer token; the server binds loopback only unless `--host` says otherwise.
