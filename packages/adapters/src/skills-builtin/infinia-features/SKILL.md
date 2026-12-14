---
name: Infinia feature tour
description: Tour of Infinia capabilities: sessions, workspace, permissions, workflows, MCP servers, skills, and memory.
---

A short tour of what Infinia can do, when to reach for each capability, and
where its entry point lives. Read only the section that matches the current
request; each section names the entry point you will actually use.

## Sessions and turns

A session is one conversation with a model; each user input starts a turn.
A busy session takes further inputs either queued (runs after the current
turn) or steered (inserted into the running turn), and the previous user
message can be edited and resent, which rewinds the session log to that point.
Turns pause for approvals on tools that need them, and the model can ask a
direct question with choices and wait for the answer. Any turn can be
cancelled. Entry point: the chat view — this is the default way work happens.

## Workspace

One workspace root is bound for the whole app. File changes made by tools are
tracked automatically: the change list shows added/modified/removed files with
line counts, the diff view shows a real line difference against the earliest
pre-change baseline, and revert restores a single file or everything, with a
missing baseline (a file the tools created) being deleted again. Edits you
make yourself in an editor are not tracked and not revertible. Entry points:
the file tools inside a session, and the workspace panel for changes, diff and
revert.

## Permissions: sandbox, policy, capability

Three concepts combine. The sandbox is a per-session level — `read-only`,
`workspace-write` or `full-access` (which needs explicit confirmation). The
approval policy decides whether asks surface (`on-request`) or never do
(`never`). Every tool statically declares an effect (read, write, execute,
network) and a scope (workspace, outside, system); the product's decision
table turns capability plus sandbox into allow, ask or deny, and user rules
can pin a verdict — allow-always remembers a choice. Reading files stays
allowed even in read-only sessions; writing outside the workspace always asks.

## Workflows and runs

A workflow is a named graph of steps: each step runs a tool call, steps
declare dependencies so execution order follows the graph, step parameters can
template in earlier steps' outputs, and conditional branches route on results.
A run either finishes, fails, hits its timeout and is cancelled, or pauses in
awaiting-approval when a step needs a decision and resumes on your call. Run
records persist, so history survives restarts. Entry points: the workflow tool
for starting one from a conversation, and the workflows panel for editing and
runs.

## MCP servers

Model Context Protocol servers bring outside tools in. Configure a server
with the `stdio` transport (a local command plus args) or `http`/`sse` (a URL
plus optional headers), then enable it; its tools appear in the tool catalog
while it is connected. By default those tools declare execute/outside, so they
ask for approval under the stricter sandboxes — a server that is clearly
read-only can say so. A connection that drops reconnects in the background
with backoff. Entry points: the MCP servers page to configure, test and
toggle; the tools show up like built-ins inside sessions.

## Skills

A skill is one directory whose name is the skill id, containing a `SKILL.md`:
frontmatter with exactly `name` and `description`, then a markdown body of
instructions for the model. Skills live in three places — shipped with the
app, your data directory, and a project's `.infinia/skills` — and a project
copy shadows a user copy, which shadows a shipped one. Skills are enabled by
default; the system prompt only ever carries one line per skill, and the full
body loads on demand through the `skill` tool. This file is itself in the
format. Entry point: write a `SKILL.md` when the user wants reusable guidance.

## Memory

Memory is persistent text in three scopes: session (this conversation only),
project (this workspace, all its sessions) and global (everywhere). What the
model sees each turn is exactly its session's entries plus the current
workspace's project entries plus all global entries — nothing outside that
set. The `memory` tool is the only write path: explicit add, update, delete
and list; nothing is memorized automatically. Use it when the user asks to
remember a preference, decision or fact across turns or sessions, and say
which scope you picked.

## Scheduled tasks

A schedule binds a workflow to a trigger — a fixed interval, a cron
expression, a daily or weekly time, or one exact date-time — and starts runs
automatically when the trigger fires, without anyone sending a message. Runs
started by a schedule are ordinary workflow runs with the same records,
approvals and notifications as manual ones. Entry point: the schedules panel
to create one from an existing workflow; use it when the user asks for
something to happen regularly or at a future time.
