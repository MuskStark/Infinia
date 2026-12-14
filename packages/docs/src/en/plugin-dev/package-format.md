---
title: Package format
audience: plugin-author
order: 2
---

## The container

A package is a ZIP file named `<plugin-id>-<version>.ipk` (for example `app.infinia.echo-0.1.0.ipk`). `plugin.json` sits at the root of the archive — no wrapping top-level folder. Entries use forward slashes and are not encrypted; there is no signature block in this version.

## plugin.json

- `kind` — the literal string `infinia-plugin`.
- `specVersion` — the integer `1`.
- `id` — the plugin id: `app.infinia.` followed by lowercase letters, digits and dashes (at most 63 characters after the prefix, starting with a letter or digit). It namespaces the plugin's servers and skills at runtime, so it must be unique and stable.
- `name` — display name, 1–80 characters.
- `description` — one line, 1–200 characters.
- `version` — three-part semantic version (`X.Y.Z`).
- `mcpServers` — optional array of server definitions: `name` (lowercase, dashes, unique within the plugin), `transport` (`stdio`, `http` or `sse`), and per transport: `command` + optional `args`/`env` for stdio (a `.mjs`/`.js`/`.cjs` file or an executable, relative to the package root), or `url` for http/sse.
- `skills` — optional array of `{path}` entries pointing at skill directories inside the package; each `SKILL.md` must pass the same validation as loose skills.

Unknown top-level keys are rejected — the manifest has no reserved-for-future fields in this version. A manifest declaring neither servers nor skills is still valid; `validate` prints a warning for it, since such a package cannot do anything yet.
