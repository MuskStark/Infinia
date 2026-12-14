---
title: Graph basics
audience: end-user
order: 2
---

A workflow graph is two lists: nodes and edges.

## Nodes

- `start` — exactly one; defines the run's input form (up to 32 fields: text, long text, number, boolean, choice, file, directory, array, object — each with label, required flag, default and bounds where applicable).
- `tool` — one tool call. Carries the tool name, its parameters, an optional per-step timeout, and a failure policy: `stop` (default), `continue`, or jump to a named node.
- `condition` — a comparison (`equals`, `not equals`, greater/less variants, `contains`, `exists`) with two outgoing ports, `then` and `else`.
- `note` — a canvas comment. Never compiled, never executed, not allowed to have edges.

Node ids are lowercase letters, digits and dashes, unique in the graph. Positions are layout hints only.

## Edges

An edge is a directed arrow `{from, fromPort?, to}`. From a start or tool node the port is `out` (writable explicitly); from a condition node it must be `then` or `else`. Notes cannot connect. The graph must be runnable: the compiler walks it into a step plan, rejects dangling references and unknown tools, and produces per-node diagnostics with the offending id when validation fails.

## Parameter templates

String values in a tool node's parameters may embed `{{ path }}` templates that resolve at run time from the run input or an upstream node's output — `{{ input.target }}`, `{{ build.outputPath }}`. Templates are validated when the graph is saved, so a typo fails at save time, not mid-run.

The run form is generated from the `start` node's field definitions, which is why every input you want to vary per run should be declared there instead of hard-coded.
