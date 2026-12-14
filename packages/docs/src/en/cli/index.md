---
title: Command line
audience: operator
order: 1
---

The `infinia` command drives everyday serving, the deployment of the cloud services and the plugin tool chain. Seven commands:

- [serve](serve) — run the backend (with or without the web bundle); flags, environment and defaults.
- [commands](commands) — the plugin chain: `init`, `validate`, `build`, `package`, `dev`, each with its parameters and output.
- [the cloud commands](cloud) — deploy the account, store and website services: flags, environment, mail, seeding and administration.
- [exit codes](exit-codes) — the four codes every command uses, for scripting.
- [scripting and CI](scripting) — non-interactive usage patterns and what to assert in automation.

Conventions shared by all commands: output is English and machine-readable (line-based JSON where structured), errors go to stderr with an `infinia:` prefix, results go to stdout. Argument parsing uses only the standard library — no CLI framework, so behavior is identical everywhere Node runs.

The quickest smoke test on a fresh machine:

```sh
infinia serve --web
```

then open the printed loopback URL. Stop with Ctrl-C (SIGINT), which shuts the server down cleanly.
