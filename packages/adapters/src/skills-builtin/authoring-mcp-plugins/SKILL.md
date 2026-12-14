---
name: Authoring MCP plugins
description: Step-by-step guide to wrapping an MCP server into an Infinia plugin (.ipk) using the infinia CLI.
---

> Pending note: the command-line portion of this guide is not final yet —
> sections 4, 5 and 6 carry `TODO(S-21)` markers and are completed once
> `specs/cli/SPEC.md` is finalized. Until then, stop at a marker and tell the
> user plainly that the CLI details are not shipped.

This skill walks through packaging an MCP server as an Infinia plugin (`.ipk`)
with the `infinia` CLI. Work through the sections in order; each ends in an
artifact the next section consumes.

## 1. Prerequisites

- An MCP server you control, reachable either as a local process or as an HTTP
  endpoint.
- A plugin id under the `app.infinia.` prefix, and a name and version for the
  package.
- The `infinia` CLI available on PATH (if it is missing, say so and stop).

## 2. Inventory the MCP server

Choose the transport first; the product's MCP client speaks three:

- `stdio` — a local process: record `command` and `args`.
- `http` / `sse` — a remote endpoint: record `url` and any required `headers`.

Also record: a short server name, whether the server needs secrets (keep them
out of the manifest), and whether its tools look read-only — that affects how
much approval friction users will see.

## 3. Plugin directory layout

- A manifest declaring the plugin id, name and version.
- An `mcp-servers` section: one entry per server, each with the transport and
  its connection fields from section 2.
- A `skills` section (optional): skill directories in `SKILL.md` format — the
  same two-field frontmatter format the product's skills use.

One server per entry; no secrets and no absolute machine-specific paths.

## 4. Build flow: infinia init → validate → build → package

TODO(S-21): fill in the exact commands, flags and on-disk layout once
`specs/cli/SPEC.md` is finalized. Do not invent command syntax before then —
name the four stages, describe what each is for (scaffold, manifest
validation, build, package), and defer every concrete flag.

## 5. Install and acceptance checklist

TODO(S-21): pending `specs/cli/SPEC.md`. Until it lands, verify a package by
installing it through the product's plugin installer and checking: the
manifest is accepted, the skills section appears in the skill list, each
declared MCP server connects and lists its tools, and uninstalling removes
everything it brought.

## 6. Common errors

TODO(S-21): pending `specs/cli/SPEC.md`. Error classes to expect, from the
installer's fail-closed rules: package spec version below 1 is rejected;
unsigned packages and unknown signing keys are rejected; private-network
install sources are refused; an install that fails midway leaves no partial
files behind. Map each to its CLI diagnostic once the CLI spec defines them.
