---
title: The SKILL.md manifest
audience: plugin-author
order: 2
---

A skill is a directory containing one `SKILL.md` file. The file starts with a small front-matter block followed by the instruction body:

```markdown
---
name: deploy-notes
description: House rules for writing deployment notes from a changelog.
---
Write deployment notes as follows...
```

Validation is strict and per-file; a skill that fails any check is refused silently (a warning is logged) and never affects other skills:

- `name` — required, 1–80 characters after trimming; this is the id the model references.
- `description` — required, 1–200 characters after trimming; this exact line is what the system prompt shows, so make it a crisp "when to use me".
- unknown front-matter fields are rejected, not ignored.
- the body below the block must be non-empty.

Keep the body in English and self-contained: the model reads it without any extra context about your machine or repository layout. Everything you would tell a new team member before handing them the task belongs here — steps, caveats, examples, stop conditions.
