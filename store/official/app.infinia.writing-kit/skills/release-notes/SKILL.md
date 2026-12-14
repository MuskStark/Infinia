---
name: Release Notes
description: Write user-facing release notes with a fixed structure and migration notes.
---
# Release notes

Write user-facing release notes for a set of changes.

## Structure

- First line: a one-sentence summary of the release's headline change.
- Sections in this order, each only when it has entries:
  **Added** (new capabilities), **Changed** (behaviour differences),
  **Fixed** (bug fixes), **Removed / Breaking** (with a migration note).
- Each entry: one line, present tense, what the user gets or must do — not
  the implementation story. "Exports now include CSV output", not
  "Refactored the export module".

## Rules

- Lead with the reader's perspective: what improves, what breaks, what to
  do about it. Breaking changes always carry an explicit migration step.
- Version and date at the top when known; semver bumps follow the change
  types (breaking → major, additions → minor, fixes → patch).
- Keep the tone factual and specific: name the affected feature or command
  instead of "various improvements".
- Group related fixes into one line when they share one cause; split them
  when the user needs to react differently.
