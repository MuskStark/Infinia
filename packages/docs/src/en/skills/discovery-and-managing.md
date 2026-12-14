---
title: Discovery and managing
audience: plugin-author
order: 3
---

## Where skills come from

Three locations are scanned (on startup, before each prompt assembly, and on every list request — no file watching):

- **builtin** — shipped with the application build.
- **user** — `<dataDir>/skills/<id>/SKILL.md`; yours to edit, survives upgrades.
- **project** — `<workspaceRoot>/.infinia/skills/<id>/SKILL.md`; versioned with the repository it belongs to.

An empty workspace means the project source simply has nothing to add.

## Shadowing

When the same id exists in several locations, exactly one copy is visible, by priority: **project beats user beats builtin**. The list reports the winner's source; the losing copies cause no errors or events. Use this to override a builtin skill per project without touching the installation.

## Enabling, disabling, uninstalling

The skill list in the extension settings can enable or disable any discovered skill; disabled skills stay installed but disappear from the prompt and from the `skill` tool. Enabled/disabled state persists per skill. Uninstalling deletes the directory:

- builtin skills cannot be uninstalled — the request is refused with a conflict error;
- user skills are removed from the data directory;
- project skills are removed from the workspace's `.infinia/skills` folder (this edit bypasses the session sandbox on purpose: it is your action, not a tool call).

Deleting or corrupting a `SKILL.md` needs no uninstall — the next scan simply drops it.
