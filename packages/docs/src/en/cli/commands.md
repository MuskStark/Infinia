---
title: Plugin commands
audience: operator
order: 2
---

The five plugin commands operate on a plugin directory. Full walkthrough with the manifest fields in [The command chain](../plugin-dev/commands); this page is the flag-level reference.

- `infinia init <dir>` — generate a plugin skeleton. Flags: `--name <display name>`, `--id <plugin id>`, `--transport stdio|http|sse`, `--yes` (non-interactive; requires `--id` explicitly). Prints every written file path, one per line. Refuses an existing directory.
- `infinia validate <dir>` — validate manifest, entries and declared resources. Prints line-JSON diagnostics; `ok` alone when clean. Exit code 1 when any error-level finding exists, 2 when the directory cannot be read.
- `infinia build <dir>` — validate, then copy the normalized package layout into `--out <dir>` (default `<dir>/dist`). Prints copied paths. Reuses validate's verdicts, so a failing validation means no `dist` is created.
- `infinia package <dir>` — build, then zip the layout into `<id>-<version>.ipk`; `--out <file>` overrides the destination (default: the plugin root). Prints the artifact's absolute path.
- `infinia dev <dir>` — validate, then register the absolute path in `<dataDir>/packages/dev.json`. Flags: `--data-dir <dir>` to target another data directory, `--remove <id>` to delete an entry instead. A same-id registration overwrites; new ids append.

Example chain for a fresh skeleton:

```sh
infinia init ./echo-plugin --yes --id app.infinia.echo
infinia validate ./echo-plugin
infinia build ./echo-plugin
infinia package ./echo-plugin
```

Each step prints what it wrote; when all four exit 0, `echo-plugin/app.infinia.echo-0.1.0.ipk` exists and can be handed to an installer.
