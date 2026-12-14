---
title: Skills
audience: plugin-author
order: 1
---

A skill is a written instruction set the model can consult on demand — domain know-how, house style, a runbook. It is **not** a tool: it cannot execute anything, and it does not appear in the tool list. It is text with a name and a one-line description.

Skills use progressive disclosure. Every enabled skill contributes exactly one line to the system prompt — its name and description. The full instructions load only when the model decides to call the `skill` tool with that id, so a large library costs almost no context until it is actually used.

- The `SKILL.md` manifest format, field by field — [The SKILL.md manifest](manifests).
- Where skills are discovered, how same-id copies shadow each other, and how enabling, disabling and uninstalling work — [Discovery and managing](discovery-and-managing).

If you want to ship code rather than text, that is a plugin with MCP servers — see [Plugin development](../plugin-dev/index). Skills and MCP servers can travel together in one plugin package.
