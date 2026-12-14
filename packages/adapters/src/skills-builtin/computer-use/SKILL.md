---
name: Computer use
description: How to read and operate other apps' windows with the computer tool — observe by accessibility tree first, act by element id, verify with a screenshot.
---

The `computer` tool reads and operates the UI of other apps on this computer.
Load this when a task needs a native app's own interface (notes, editors,
system utilities, apps without a CLI). For anything a CLI, API, MCP server or
file can do, use that instead — it is faster and more reliable than pixels. If `computer` is not among
your tools, this machine cannot run computer use; say so and stop.

## Loop

1. `list-apps` once, to learn the exact app name. Pass that name as `app`.
2. `observe` the app. You get the accessibility tree (one line per element,
   the line starts with its element id) and a screenshot of its window.
3. Pick the target from the tree. Act by `element` id whenever an element
   fits: `click`, `set-value`, `perform` (only an action the element's line
   lists), `scroll`.
4. Use coordinates (`x`, `y` in pixels of the latest screenshot) only when
   no element covers the target — canvases, games, custom-drawn views.
5. Every action answers with the new state. Look at it before the next
   step: confirm the change is visible. An unchanged screen means the action
   did not land — change approach, do not repeat the same call.
6. Stop when the requested state is visible in an observation, and say what
   you did. Finish with `release`.

## Choosing an action

- **Text into a field**: prefer `set-value` on the field's element. If the
  field is not settable, `click` it, then `type`.
- **Buttons, menu items, rows, checkboxes**: `click` the element.
- **Keyboard**: `press-key` goes to whatever has focus in the app. Click the
  target first. Key names follow xdotool: `Return`, `Tab`, `Escape`, `Up`,
  `a`, `cmd+a` on macOS, `ctrl+a` on Windows and Linux, `shift+Tab`.
- **Scrolling**: `scroll` with `pages` (1–20); add `element` to scroll a
  specific pane.
- **Dragging**: `drag` uses screenshot coordinates for both ends.

## Rules that keep you out of trouble

- Element ids belong to the latest observation of that app in this
  conversation. After any new observation, earlier ids are invalid
  (`COMPUTER_STALE_STATE` → observe again).
- The tree can be truncated (`truncated` lists why). When the element you
  need is missing, scroll or narrow the view and observe again; do not guess
  an id.
- `effect` tells you whether an action may have reached the app. A failure
  with `effect` `possible` or `applied` may already have happened: observe
  before retrying, never resend blindly.
- `COMPUTER_PERMISSION_REQUIRED`: the operating system has not granted the
  helper access. Call `request-access`, tell the user what the system asks
  them to grant, and wait. If it is still missing afterwards, stop and say
  what is missing — do not look for another way to drive the app.
- `COMPUTER_ACTION_REFUSED`: the app cannot take this input in the
  background. Tell the user; do not switch to global input.
- Apps that store passwords are refused by the runtime. Do not work around it.
- Never type secrets, never confirm purchases, deletions or system security
  settings on your own — ask the user first and let them approve the step.
- Screenshots are small (long side 1280 px). Read text from the tree when
  the image is too coarse.
