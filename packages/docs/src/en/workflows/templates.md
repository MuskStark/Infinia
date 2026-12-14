---
title: Templates and import/export
audience: end-user
order: 4
---

## Templates

The application ships a set of ready-made workflow templates. Picking one creates a normal editable workflow pre-filled with a working graph — a starting point to adjust rather than a locked preset. Templates cover common patterns: a single-tool maintenance job, a condition branch, a multi-step pipeline with an approval in the middle.

## Export and import

Export writes one JSON document describing the workflow:

- `kind` — always the literal workflow document marker.
- `specVersion` — the format version (currently 1).
- `name` — the workflow name.
- `graph` — the full graph (nodes and edges) exactly as stored.
- `exportedAt` — optional export timestamp.

The exported file uses the `.ipk` extension like plugin packages; the two are distinguished by content, not by suffix. Import accepts such a document, validates `kind` and `specVersion`, then compiles the graph through the same validation a save would run — a broken import is rejected with per-node diagnostics instead of half-landing. Import therefore round-trips: export from one installation, import on another, and the workflow arrives exactly as it left.

There is deliberately no silent migration: a document from a newer format version is refused, so old files fail loudly rather than losing fields.
