---
title: Sandbox levels
audience: end-user
order: 2
---

The sandbox level is chosen when you create a session (or later in its header) and bounds what tools can touch.

## Read-only

Reads inside the workspace are allowed. Writes anywhere are denied outright; commands and network calls ask. Use it for reviewing, exploring or answering questions about a codebase you do not want touched.

## Workspace-write

The working default. Writes inside the bound workspace root are allowed without prompting; writes outside it, commands and network calls ask for approval. Paths are containment-checked: `..` segments, absolute paths and symlinks that escape the root are rejected before any tool runs.

## Full access

Everything is allowed without approval prompts. Because this removes the safety net, switching a session to full access requires an explicit confirmation each time; the interface refuses the change without it. Compound commands (anything with `&&`, `;` or `|`) are judged by their strictest sub-command, so they cannot smuggle a quiet write through.

## The decision table

The effect and scope of a tool, crossed with the session sandbox, give the verdict:

- read, workspace — allow at every level
- read, outside the workspace — asks at read-only and workspace-write, allowed only at full access
- write, workspace — denied at read-only, allowed at workspace-write and full access
- write, outside — denied at read-only, asks at workspace-write, allowed at full access
- execute, inside or outside — asks at read-only and workspace-write, allowed at full access
- network — asks at read-only and workspace-write, allowed at full access

An ask becomes an approval card when the policy is `on-request`, and a denial when the policy is `never`. Your recorded rules (next page) can flip the verdict per tool before any of this applies.
