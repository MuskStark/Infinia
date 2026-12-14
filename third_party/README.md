# third_party

Upstream code taken into Infinia. Rules live in `AGENTS.md` (the upstream-code rule); this directory records
what was taken and how it was changed.

- `port-manifest.json` — the ledger: named upstreams (repository, commit) and every
  ported file or tree with its modifications.
- `../NOTICE.md` — the user-facing notice for the upstreams.
- `../vendor/cherry-ui` — currently the only vendored tree (Cherry Studio `packages/ui`,
  MIT).

## Porting process (four steps)

1. **Copy only what the card names.** Take files from an upstream the card lists
   (currently Cherry Studio at the commit pinned in `port-manifest.json`), nothing else.
   The upstream checkout itself stays outside this repository (see the README dev
   section) — only the copied files are committed.
2. **Keep the header, mark the change.** Preserve the upstream copyright and licence
   header verbatim and append `// Modified by Infinia, 2026: <one line on what changed>`.
3. **Register it.** Add an entry to `third_party/port-manifest.json`: source path,
   target path, upstream commit, and a description of the modifications.
4. **Adapt and test.** Fit the code to this project's protocol and design tokens, and
   add at least one test built from a spec example before the card is done.
