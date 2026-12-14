---
title: Acceptance and diagnostics
audience: plugin-author
order: 4
---

## After install: what to check

1. The plugin appears in the extension overview with its declared servers and skills (dev-registered plugins show up the same way).
2. Each stdio server connects: status `connected`, and its tools are listed under the server.
3. Each skill appears in the skill list with the right source and can be toggled.
4. A session can call one of the plugin's tools and get a real result; under the default approval policy the first risky call asks, as any tool would.
5. `infinia validate` on the source directory still prints `ok` — catches files edited after packaging.

## Diagnostic codes

`validate` prints one JSON object per finding: `path` (location inside the manifest), `code`, English `message`. The codes you will actually meet:

- `MANIFEST_PARSE` — the file is not valid JSON.
- `KIND_MISMATCH` / `SPEC_MISSING` / `SPEC_UNSUPPORTED` — wrong `kind` literal, missing or future `specVersion`.
- `ID_PREFIX` / `ID_SYNTAX` — id lacks the `app.infinia.` prefix or breaks its character rules.
- `NAME_EMPTY` / `DESC_TOO_LONG` — display fields out of range.
- `VERSION_MISSING` / `VERSION_INVALID` — not a three-part semver.
- `UNKNOWN_FIELD` — a top-level key this version does not know.
- `DUP_SERVER` / `SERVER_NAME_SYNTAX` — duplicate or malformed server name.
- `ENTRY_MISSING` / `ENTRY_NOT_FOUND` / `ENTRY_TYPE` / `URL_MISSING` / `URL_SCHEME` — the transport's entry is absent, points at nothing, has the wrong file type, or the URL is not http/https.
- `SKILL_DIR_MISSING` / `SKILL_MANIFEST_INVALID` — a declared skill directory is absent or its `SKILL.md` fails validation.
- `PATH_ESCAPE` — a declared path leaves the package.
- `TYPE_MISMATCH` — a field has the wrong JSON type.
- `EMPTY_PLUGIN` — warning only: no servers and no skills declared.

Fix the first error, re-run, repeat — validate reports all findings per run, in file order.
