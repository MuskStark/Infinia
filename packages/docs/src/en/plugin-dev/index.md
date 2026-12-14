---
title: Plugin development
audience: plugin-author
order: 1
---

A plugin is a directory that bundles MCP servers and skills into one installable package. This section walks the whole path from an empty directory to a published, installed package:

- What a package contains and every `plugin.json` field — [Package format](package-format).
- The command chain `infinia init`, `validate`, `build`, `package`, `dev`, one by one — [The command chain](commands).
- Registering a local directory with a running host and the acceptance checklist, including the diagnostic codes `validate` prints — [Acceptance and diagnostics](acceptance-and-errors).
- The store from the user's side: the signed catalog, the store page and its settings — [Plugin store](store).
- How packages get onto a machine, with the two-step confirmation — [Installing plugins](installing) (end-user view) and [Publishing plugins](publishing) (getting your own package listed).

Skills alone can ship as plain directories (see [Skills](../skills/index)); plugins are the right unit once you also ship MCP servers, or when you want one versioned artifact to distribute through the store. The container format is intentionally boring — a ZIP with a JSON manifest at its root — so any tool chain can produce one.
