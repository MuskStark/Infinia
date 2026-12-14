---
name: Text Tools
description: When to use the count_text, convert_case and compact_blank_lines tools.
---
# Using the text tools

The text-tools package starts a local MCP server (`text-tools`) with three
deterministic tools. Prefer them over doing the same work by hand whenever
exactness matters.

## When to use which tool

- **count_text** — the model should never count characters or words itself;
  token-based estimates drift. Use it for character/word/line counts: "how
  long is this paragraph", "does the abstract fit 200 words", "how many
  lines did the log grow".
- **convert_case** — for mechanical recasing of identifiers, headings or
  snippets: `upper` for constants and headings, `lower` for normalizing
  email addresses or tags, `title` for display titles. Never let the model
  retyping a string "by eye" introduce typos.
- **compact_blank_lines** — before pasting scraped or generated text into a
  document: collapses runs of blank lines to one and strips trailing spaces
  per line, without touching the content itself.

## How to call

All three take a `text` string argument (`convert_case` also takes `mode`).
They are pure functions over the given text: no files are read or written,
so they are safe inside any sandbox level. Feed the exact text as the
argument — do not ask the user to copy it anywhere.
