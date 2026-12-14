---
title: Exit codes
audience: operator
order: 4
---

Every command uses the same four codes:

- **0** — success.
- **1** — usage error or validation failure: unknown command, missing or invalid flag value, an existing target directory for `init`, error-level diagnostics from `validate`/`build`/`package`/`dev`.
- **2** — runtime failure: the file system is unreadable or unwritable, ZIP packaging failed, or (for `validate` and its dependents) the plugin directory itself cannot be read.
- **130** — the process was interrupted by SIGINT during interactive prompting (`init`'s questions); nothing was written.

Warnings never change the exit code — an empty plugin validates with a warning and still exits 0. Scripts should branch on the code, not on stdout text; `validate`'s diagnostics are line-JSON for exactly that purpose.
