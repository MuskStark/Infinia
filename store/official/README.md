# Official store resources

This directory is the **single source of truth** for Infinia's official store
packages (specs/store R28). Everything the store lists under the official
publisher is authored here; nothing is uploaded by hand.

## Layout

```
store/official/
  README.md                        ← this file
  app.infinia.<slug>/              ← one directory per package, named by its package id
    plugin.json                    ← the manifest (specs/cli 清单字段表; grammar in specs/packages)
    CHANGELOG.md                   ← one `## <version>` section per release, newest first
    skills/<name>/SKILL.md         ← skill directories, exactly as declared
    mcp/…                          ← stdio MCP server entry files, exactly as declared
```

Package ids must match `^app\.infinia\.[a-z0-9][a-z0-9-]{0,62}$` and must equal
their directory name. Nothing else lives here (no build output, no `.ipk`
artifacts — those are built on demand).

## Versioning rule

- Versions are SemVer `X.Y.Z`. A release = bump `version` in `plugin.json`
  **and** add a matching `## <version>` section to that package's
  `CHANGELOG.md` (the section body becomes the published release notes).
- Publishing never downgrades or overwrites: `scripts/store-official.mjs`
  publish skips a version already on the shelf and fails if the manifest
  version is not newer (SemVer) than the shelf's latest.
- Every file the manifest declares must exist (`skills[].path` with a
  `SKILL.md`, stdio `command` files).

## How to add a resource

1. `mkdir store/official/app.infinia.<slug>` and author `plugin.json`,
   `CHANGELOG.md` (starting at `## 1.0.0`) and the declared content.
2. Local check: `node scripts/store-official.mjs verify`.
3. Open a pull request — CI runs `verify` and a `publish --dry-run`, so a
   broken or downgrading change is red before merge.
4. Merge to `main` — CI publishes the new version/ package to the production
   cloud through the same publisher API any third party uses
   (`.github/workflows/store-official.yml`; bootstrap credentials are a
   one-time `infinia cloud seed --email <official address> --password <secret>`
   on a fresh cloud, specs/store R28).

## Consumers

- `infinia cloud seed` (no `--packages`) imports exactly these directories,
  built with the real `infinia package` pipeline (specs/cli R14).
- `scripts/store-official.mjs verify|publish` reads this directory.
- CI (`.github/workflows/store-official.yml`) verifies on every PR and
  publishes to production on `main`.
