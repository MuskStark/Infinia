---
title: Running workflows
audience: end-user
order: 3
---

## Manual runs and the input form

Press run on a workflow (or `POST /api/v1/workflows/:id/runs`). If the `start` node declares inputs, the run form appears first, generated from the field definitions with defaults filled in. The run is accepted asynchronously — the panel opens on a `running` record and live-updates.

## The run panel

Each step shows one of five states: `pending`, `running`, `completed`, `failed`, `skipped`. The run itself is `running`, `awaiting-approval`, `completed`, `failed` or `cancelled`. When a step needs an approval the run pauses at `awaiting-approval` and the ordinary approval card appears; allowing it resumes the exact step. Cancelling a run cancels the running step, resolves any open approval as a denial and marks not-yet-run steps `skipped`.

## Failure, stop conditions and resume

A failing step follows its failure policy: stop the run (remaining steps skip), continue with the next branch, or jump to the node you named. A stopped run is a record, not a dead end: **resume** starts a NEW run that inherits the source run's input, sandbox and completed step outputs, and begins at the failed step (or any step you pick). The new run keeps a link to the run it resumed, so the chain of attempts stays readable in history.

## Schedules

Schedules launch runs without you: a trigger of `interval`, `cron`, `daily` (at a wall-clock time), `weekly` (a weekday and time) or `once` (a specific moment). A schedule binds one workflow, optional fixed inputs and an optional sandbox. Creating a schedule validates that the workflow's required inputs can be satisfied. Runs fired by a schedule are marked by their trigger, so you can tell scheduled runs from manual ones in history; a past `once` trigger cannot be re-enabled. **Fire now** delivers one immediate run without touching the schedule's next fire time.
