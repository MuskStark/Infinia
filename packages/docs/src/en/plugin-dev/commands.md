---
title: The command chain
audience: plugin-author
order: 3
---

Five commands cover the life of a plugin; they are local file operations and never talk to a running host except `dev`, which only writes a registration file. Global conventions: English output, errors on stderr with an `infinia:` prefix, exit codes documented in [Exit codes](../cli/exit-codes).

## infinia init

```sh
infinia init ./echo-plugin
```

Creates a skeleton in a NEW directory (refuses if it exists, even empty). Interactive on a terminal: display name, plugin id (default derived from the directory name), transport, entry command; Enter accepts the default. With `--yes` it runs non-interactively taking defaults, but `--id` must then be given explicitly — no implicit naming in scripts. The skeleton is a runnable minimal stdio MCP server plus one skill, so the rest of the chain works immediately. Ctrl-C during the questions aborts with exit code 130 and writes nothing.

## infinia validate

Checks the manifest (parseable, kind, spec version, id syntax and prefix, field lengths, semver, no unknown keys), each server entry (unique names, entry exists for stdio, URL scheme for http/sse), each skill directory, and path containment (`..` or absolute paths are rejected). Prints one line-JSON diagnostic per problem with a stable code; a clean pass prints `ok`. Warnings (like an empty package) do not change the exit code.

## infinia build

Runs exactly the same validation, then copies the manifest, declared skill directories and stdio entry files into a clean `dist/` directory (cleared first if present). Build output is the normalized layout the packager consumes.

## infinia package

Builds first, then zips `dist/` into `<id>-<version>.ipk` at the plugin root (`--out` moves it). The package root contains `plugin.json` directly.

## infinia dev

Validates, then registers the directory's absolute path in `<dataDir>/packages/dev.json` so a running host loads it from source. Same id overwrites, new ids append; `--remove <id>` deletes an entry. See [Acceptance and diagnostics](acceptance-and-errors) for what the host does with the registration.
