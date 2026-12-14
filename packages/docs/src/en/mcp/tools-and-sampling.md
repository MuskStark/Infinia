---
title: Tools, sampling and forms
audience: plugin-author
order: 3
---

## Server tools in sessions

Each MCP tool is projected into the session's tool list under a namespaced name (`mcp__<server>__<tool>`). Projection is per-session: the same server tool can appear in many sessions at once, multiplexed over the one standing connection.

Permissions apply exactly as for built-in tools: a projected tool gets a conservative default capability declaration, so first use of a network or write-shaped tool raises an approval card under the `on-request` policy. An always-allow decision records a rule for the projected name and stops asking for that tool.

## Sampling — the server asks the model

A server can request a model completion (`sampling/createMessage`). Infinia keeps the human in charge: the request becomes an approval card of kind `sampling`; allowing it runs the call against the session's model, denying it returns a refusal to the server. Each server also has a rolling budget of sampling requests; exhausting it produces a warning notification and further requests are refused until the window clears.

## Forms — the server asks you

A server can request a constrained form (`elicitation/create`). The form is delivered as an approval card of kind `form` with the requested schema; you fill it in the interface, and the answer goes back to the server. Cancelling the card answers with an explicit cancel. Forms cannot bypass approvals, timeouts or cancellations — the same fail-closed rules as everywhere else.

## When things fail

- Connection errors mark the server `failed` with the reason; in-flight calls settle with a failure frame and the backoff reconnect takes over.
- A tool call that exceeds its deadline settles as a timeout error instead of hanging the turn.
- A direct call (from the interface, not a session) refuses sampling outright and cancels forms — those channels only belong to conversation turns.
