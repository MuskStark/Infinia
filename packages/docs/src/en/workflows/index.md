---
title: Workflows
audience: end-user
order: 1
---

A workflow is a small graph of tool steps that runs without a model improvising between them. Where a chat session is open-ended — you steer, the model chooses — a workflow is a fixed recipe: run this tool, branch on that result, stop or continue on failure. Use one when the steps are known in advance and you want them repeatable: nightly maintenance, a release checklist, a batch conversion.

- The smallest set of graph concepts (nodes, edges, parameter templates) — [Graph basics](graph-basics).
- Running: manual triggers, schedules, the input form, what the run panel shows, resuming a failed run — [Running workflows](running).
- Templates and the import/export format — [Templates and import/export](templates).

Every run is recorded: the compiled step plan, per-step status and outputs survive restarts, so history is auditable and failures are resumable rather than fatal. Runs reuse the same permission system as chat sessions — a risky step pauses the run for an approval instead of silently proceeding (see [Approvals and rules](../permissions/approvals-and-rules)).
