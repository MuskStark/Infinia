---
title: Approvals and rules
audience: end-user
order: 3
---

## The approval card

When a call is judged ask-worthy, a card appears in the conversation with the tool, the target and the reason. Three decisions:

- **Allow once** — this call runs; the next identical call asks again.
- **Always allow** — this call runs and a rule is recorded so future calls from this tool (matched on the target, e.g. the exact command string) stop asking. The rule lands in the session's project scope.
- **Deny** — the call fails with a permission error; the turn continues or you cancel it.

Leaving the card open does not block forever: approvals time out, and a timeout or a cancelled turn resolves the card as a denial. Nothing runs without an explicit allow.

## User rules

The rule list is ordered and first-match-wins. Each rule names a tool, an optional match string and a decision (`allow`, `ask`, `deny`). A matched `allow` flips an ask verdict to allow; a matched `ask` forces the card even in a permissive sandbox; a matched `deny` refuses the call before anything else is consulted. You can add, reorder and delete rules from the settings interface; `always allow` on an approval card appends one for you.

## Escalation is deliberate

Lowering a sandbox (workspace-write to read-only) is a normal change. Raising a session to full access always requires the explicit confirmation checkbox — with the policy, the rules and the sandbox all saying yes, that confirmation is the last gate, and it is never skipped or remembered.
