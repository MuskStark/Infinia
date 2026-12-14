---
title: Permissions
audience: end-user
order: 1
---

Three orthogonal concepts decide what a tool may do. They do not hide or replace each other; every tool call passes through all three.

1. **Sandbox level** — a per-session setting: `read-only`, `workspace-write` or `full-access`. See [Sandbox levels](sandbox-levels).
2. **Approval policy** — a per-session setting: `on-request` shows an approval card whenever a call is judged risky; `never` denies those calls outright.
3. **Tool capability declaration** — each tool statically declares an effect (`read`, `write`, `execute`, `network`) and a scope (`workspace`, `outside`, `system`).

The sandbox level and the capability together map to a verdict: allow, ask, or deny. A verdict of **ask** with the `on-request` policy shows an approval card — that flow, the three decisions and the rules you can record are covered in [Approvals and rules](approvals-and-rules). Escalating a session to full access always needs an explicit confirmation, regardless of policy.

Everything is fail-closed: an approval that times out or is cancelled counts as a denial, and a denied call never runs.
