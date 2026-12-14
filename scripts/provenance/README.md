# provenance fence config

Inputs for `scripts/check-provenance.mjs` (plan card R0.1, cut-over criterion B).

- `forbidden-patterns.txt` — one JS RegExp source per line; `#` lines are comments.
  **Single source of truth was the table in the rebuild plan (archived outside the
  repository) §6 card
  R0.1** — do not add or remove patterns here. JS RegExp has no inline `(?i)`, so the
  checker compiles every pattern with the `i` flag; the plan's `(?i)fengyu` row is
  stored bare and still matches any casing.
- `scope.json` — `exemptRoots`: repo-relative paths (directory prefixes or exact
  files) skipped by the scan.

## Exemptions and why

The old product line (v1) was removed from the repository on 2026-12-13, so
nothing of it is left to exempt. The list holds only the fence's own files:

| Path | Reason |
|---|---|
| `scripts/provenance` | this fence's own config; the patterns file must quote the identifiers |
| `scripts/check-provenance.mjs`, `scripts/check-provenance.test.mjs` | the fence itself and its tests quote the identifiers to detect them |


`AGENTS.md` is not exempt: its wording was adjusted so it passes the fence.

Only files with actual hits are exempted; everything else stays inside the fence.
