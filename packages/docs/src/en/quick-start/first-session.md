---
title: Your first session
audience: end-user
order: 4
---

Four concepts cover almost everything you will see in the chat interface.

- **Session** — one conversation with its own title, model, sandbox level and approval policy. Sessions are listed in the left bar, can be pinned, archived and renamed.
- **Turn** — one exchange: everything that happens between you pressing Enter and the assistant finishing. While a turn runs you can queue another message, insert one ahead of the model's next call, or cancel the turn.
- **Approval** — when a tool call is judged risky for the current sandbox, a card appears with three choices: allow once, always allow (records a rule), or deny. Denials, timeouts and cancellations all fail the tool call safely (fail-closed).
- **Workspace** — the single root directory tools operate on. Changes made by tools are tracked per file with line counts and can be diffed and rolled back from the workspace panel.

Send a message, and while the assistant works you will see tool calls appear as cards with their status and, where applicable, diffs, command output or search results.

## Where to go next

- [Permissions](../permissions/index) explains the three orthogonal concepts (sandbox, approval policy, tool capability) and the decision table behind every approval card.
- [Workflows](../workflows/index) turn multi-step tool chains into reusable graphs you can run unattended or on a schedule.
- Token consumption per day and per model is on the usage page under settings — see [Settings and data](../configuration/settings-and-data).
