---
title: Scripting and CI
audience: operator
order: 5
---

## Non-interactive by default

When stdin is not a terminal, `infinia init` behaves as if `--yes` were passed: all skeleton answers take defaults, and `--id` becomes REQUIRED (scripts must not depend on implicit naming). This makes the whole chain safe in CI with no extra flags:

```sh
infinia init ./p --yes --id app.infinia.p   && infinia validate ./p   && infinia build ./p   && infinia package ./p
```

Assert on exit codes (see [Exit codes](exit-codes)) — 0 means the artifact exists at the path the last command printed.

## Reading structured output

`validate` emits one JSON object per diagnostic, so a CI step can filter by code:

```sh
infinia validate ./p | grep -c '"code"'
```

Warnings and errors differ only in content; use the exit code to decide pass/fail and the JSON for reporting.

## Running the server in automation

Provide `INFINIA_TOKEN` (and optionally the provider seed variables from [Environment variables](../configuration/environment)), then wait for readiness by polling the health endpoint from [serve](serve) — the server is ready exactly when health answers ok. Point `--workspace` at a prepared directory so file tools have a bound root from the first request. For local plugin development against that server, `infinia dev` registers source directories without rebuilding packages.
