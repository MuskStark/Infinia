---
title: Configuration
audience: operator
order: 1
---

Everything Infinia needs to run is configured through four surfaces. This section explains what each one owns and where its values live.

- **Providers and models** — which model services exist, their keys, and the model catalogue. See [Providers and models](providers-and-models).
- **The settings document** — four groups (`appearance`, `chat`, `client`, `system`) with distinct update semantics; also the data directory and the token-usage view. See [Settings and data](settings-and-data).
- **Environment variables and CLI flags** — the fail-closed basics (token, port, CORS) and the first-boot provider seed. See [Environment variables](environment).
- **The data directory on disk** — where sessions, snapshots, logs and skills live. See [Settings and data](settings-and-data).
- **Account and cloud origin** — optional sign-in (needed only for publishing to the store) and where a self-hosted cloud service is configured. See [Account](account).

Configuration is local by construction: the server binds to loopback, requires a bearer token for every route except the health check, and stores everything in one data directory you can back up with a file copy. The one optional remote service is the Infinia cloud (accounts and the plugin store) — talking to it is off by default, and pointing the app elsewhere than the official service is a single setting on the [account page](account).
