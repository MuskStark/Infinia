/**
 * The shipped builtin skills (spec S-08 R10), carried with the build the
 * same way the model catalog is (plan §9.4 todo 5: `tsc -b` copies no data
 * files, so the markdown is inlined verbatim from
 * `packages/adapters/src/skills-builtin/<id>/SKILL.md` — the canonical
 * source — through JSON string escaping). The composition root materializes
 * them under the data directory at boot and hands that directory to
 * `SkillService` as the `builtinRoot`; `builtinSkillsRoot()` is preferred
 * when it actually serves the files (source-tree runs).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { builtinSkillsRoot } from '@infinia/v2-adapters'

/** One carried builtin skill: id plus the verbatim `SKILL.md` bytes. */
export interface CarriedBuiltinSkill {
  readonly id: string
  readonly markdown: string
}

export const BUILTIN_SKILLS: readonly CarriedBuiltinSkill[] = [
  {
    id: "authoring-mcp-plugins",
    markdown: "---\nname: Authoring MCP plugins\ndescription: Step-by-step guide to wrapping an MCP server into an Infinia plugin (.ipk) using the infinia CLI.\n---\n\n> Pending note: the command-line portion of this guide is not final yet —\n> sections 4, 5 and 6 carry `TODO(S-21)` markers and are completed once\n> `specs/cli/SPEC.md` is finalized. Until then, stop at a marker and tell the\n> user plainly that the CLI details are not shipped.\n\nThis skill walks through packaging an MCP server as an Infinia plugin (`.ipk`)\nwith the `infinia` CLI. Work through the sections in order; each ends in an\nartifact the next section consumes.\n\n## 1. Prerequisites\n\n- An MCP server you control, reachable either as a local process or as an HTTP\n  endpoint.\n- A plugin id under the `app.infinia.` prefix, and a name and version for the\n  package.\n- The `infinia` CLI available on PATH (if it is missing, say so and stop).\n\n## 2. Inventory the MCP server\n\nChoose the transport first; the product's MCP client speaks three:\n\n- `stdio` — a local process: record `command` and `args`.\n- `http` / `sse` — a remote endpoint: record `url` and any required `headers`.\n\nAlso record: a short server name, whether the server needs secrets (keep them\nout of the manifest), and whether its tools look read-only — that affects how\nmuch approval friction users will see.\n\n## 3. Plugin directory layout\n\n- A manifest declaring the plugin id, name and version.\n- An `mcp-servers` section: one entry per server, each with the transport and\n  its connection fields from section 2.\n- A `skills` section (optional): skill directories in `SKILL.md` format — the\n  same two-field frontmatter format the product's skills use.\n\nOne server per entry; no secrets and no absolute machine-specific paths.\n\n## 4. Build flow: infinia init → validate → build → package\n\nTODO(S-21): fill in the exact commands, flags and on-disk layout once\n`specs/cli/SPEC.md` is finalized. Do not invent command syntax before then —\nname the four stages, describe what each is for (scaffold, manifest\nvalidation, build, package), and defer every concrete flag.\n\n## 5. Install and acceptance checklist\n\nTODO(S-21): pending `specs/cli/SPEC.md`. Until it lands, verify a package by\ninstalling it through the product's plugin installer and checking: the\nmanifest is accepted, the skills section appears in the skill list, each\ndeclared MCP server connects and lists its tools, and uninstalling removes\neverything it brought.\n\n## 6. Common errors\n\nTODO(S-21): pending `specs/cli/SPEC.md`. Error classes to expect, from the\ninstaller's fail-closed rules: package spec version below 1 is rejected;\nunsigned packages and unknown signing keys are rejected; private-network\ninstall sources are refused; an install that fails midway leaves no partial\nfiles behind. Map each to its CLI diagnostic once the CLI spec defines them.\n",
  },
  {
    id: "computer-use",
    markdown: "---\nname: Computer use\ndescription: How to read and operate other apps' windows with the computer tool — observe by accessibility tree first, act by element id, verify with a screenshot.\n---\n\nThe `computer` tool reads and operates the UI of other apps on this computer.\nLoad this when a task needs a native app's own interface (notes, editors,\nsystem utilities, apps without a CLI). For anything a CLI, API, MCP server or\nfile can do, use that instead — it is faster and more reliable than pixels. If `computer` is not among\nyour tools, this machine cannot run computer use; say so and stop.\n\n## Loop\n\n1. `list-apps` once, to learn the exact app name. Pass that name as `app`.\n2. `observe` the app. You get the accessibility tree (one line per element,\n   the line starts with its element id) and a screenshot of its window.\n3. Pick the target from the tree. Act by `element` id whenever an element\n   fits: `click`, `set-value`, `perform` (only an action the element's line\n   lists), `scroll`.\n4. Use coordinates (`x`, `y` in pixels of the latest screenshot) only when\n   no element covers the target — canvases, games, custom-drawn views.\n5. Every action answers with the new state. Look at it before the next\n   step: confirm the change is visible. An unchanged screen means the action\n   did not land — change approach, do not repeat the same call.\n6. Stop when the requested state is visible in an observation, and say what\n   you did. Finish with `release`.\n\n## Choosing an action\n\n- **Text into a field**: prefer `set-value` on the field's element. If the\n  field is not settable, `click` it, then `type`.\n- **Buttons, menu items, rows, checkboxes**: `click` the element.\n- **Keyboard**: `press-key` goes to whatever has focus in the app. Click the\n  target first. Key names follow xdotool: `Return`, `Tab`, `Escape`, `Up`,\n  `a`, `cmd+a` on macOS, `ctrl+a` on Windows and Linux, `shift+Tab`.\n- **Scrolling**: `scroll` with `pages` (1–20); add `element` to scroll a\n  specific pane.\n- **Dragging**: `drag` uses screenshot coordinates for both ends.\n\n## Rules that keep you out of trouble\n\n- Element ids belong to the latest observation of that app in this\n  conversation. After any new observation, earlier ids are invalid\n  (`COMPUTER_STALE_STATE` → observe again).\n- The tree can be truncated (`truncated` lists why). When the element you\n  need is missing, scroll or narrow the view and observe again; do not guess\n  an id.\n- `effect` tells you whether an action may have reached the app. A failure\n  with `effect` `possible` or `applied` may already have happened: observe\n  before retrying, never resend blindly.\n- `COMPUTER_PERMISSION_REQUIRED`: the operating system has not granted the\n  helper access. Call `request-access`, tell the user what the system asks\n  them to grant, and wait. If it is still missing afterwards, stop and say\n  what is missing — do not look for another way to drive the app.\n- `COMPUTER_ACTION_REFUSED`: the app cannot take this input in the\n  background. Tell the user; do not switch to global input.\n- Apps that store passwords are refused by the runtime. Do not work around it.\n- Never type secrets, never confirm purchases, deletions or system security\n  settings on your own — ask the user first and let them approve the step.\n- Screenshots are small (long side 1280 px). Read text from the tree when\n  the image is too coarse.\n",
  },
  {
    id: "infinia-features",
    markdown: "---\nname: Infinia feature tour\ndescription: Tour of Infinia capabilities: sessions, workspace, permissions, workflows, MCP servers, skills, and memory.\n---\n\nA short tour of what Infinia can do, when to reach for each capability, and\nwhere its entry point lives. Read only the section that matches the current\nrequest; each section names the entry point you will actually use.\n\n## Sessions and turns\n\nA session is one conversation with a model; each user input starts a turn.\nA busy session takes further inputs either queued (runs after the current\nturn) or steered (inserted into the running turn), and the previous user\nmessage can be edited and resent, which rewinds the session log to that point.\nTurns pause for approvals on tools that need them, and the model can ask a\ndirect question with choices and wait for the answer. Any turn can be\ncancelled. Entry point: the chat view — this is the default way work happens.\n\n## Workspace\n\nOne workspace root is bound for the whole app. File changes made by tools are\ntracked automatically: the change list shows added/modified/removed files with\nline counts, the diff view shows a real line difference against the earliest\npre-change baseline, and revert restores a single file or everything, with a\nmissing baseline (a file the tools created) being deleted again. Edits you\nmake yourself in an editor are not tracked and not revertible. Entry points:\nthe file tools inside a session, and the workspace panel for changes, diff and\nrevert.\n\n## Permissions: sandbox, policy, capability\n\nThree concepts combine. The sandbox is a per-session level — `read-only`,\n`workspace-write` or `full-access` (which needs explicit confirmation). The\napproval policy decides whether asks surface (`on-request`) or never do\n(`never`). Every tool statically declares an effect (read, write, execute,\nnetwork) and a scope (workspace, outside, system); the product's decision\ntable turns capability plus sandbox into allow, ask or deny, and user rules\ncan pin a verdict — allow-always remembers a choice. Reading files stays\nallowed even in read-only sessions; writing outside the workspace always asks.\n\n## Workflows and runs\n\nA workflow is a named graph of steps: each step runs a tool call, steps\ndeclare dependencies so execution order follows the graph, step parameters can\ntemplate in earlier steps' outputs, and conditional branches route on results.\nA run either finishes, fails, hits its timeout and is cancelled, or pauses in\nawaiting-approval when a step needs a decision and resumes on your call. Run\nrecords persist, so history survives restarts. Entry points: the workflow tool\nfor starting one from a conversation, and the workflows panel for editing and\nruns.\n\n## MCP servers\n\nModel Context Protocol servers bring outside tools in. Configure a server\nwith the `stdio` transport (a local command plus args) or `http`/`sse` (a URL\nplus optional headers), then enable it; its tools appear in the tool catalog\nwhile it is connected. By default those tools declare execute/outside, so they\nask for approval under the stricter sandboxes — a server that is clearly\nread-only can say so. A connection that drops reconnects in the background\nwith backoff. Entry points: the MCP servers page to configure, test and\ntoggle; the tools show up like built-ins inside sessions.\n\n## Skills\n\nA skill is one directory whose name is the skill id, containing a `SKILL.md`:\nfrontmatter with exactly `name` and `description`, then a markdown body of\ninstructions for the model. Skills live in three places — shipped with the\napp, your data directory, and a project's `.infinia/skills` — and a project\ncopy shadows a user copy, which shadows a shipped one. Skills are enabled by\ndefault; the system prompt only ever carries one line per skill, and the full\nbody loads on demand through the `skill` tool. This file is itself in the\nformat. Entry point: write a `SKILL.md` when the user wants reusable guidance.\n\n## Memory\n\nMemory is persistent text in three scopes: session (this conversation only),\nproject (this workspace, all its sessions) and global (everywhere). What the\nmodel sees each turn is exactly its session's entries plus the current\nworkspace's project entries plus all global entries — nothing outside that\nset. The `memory` tool is the only write path: explicit add, update, delete\nand list; nothing is memorized automatically. Use it when the user asks to\nremember a preference, decision or fact across turns or sessions, and say\nwhich scope you picked.\n\n## Scheduled tasks\n\nA schedule binds a workflow to a trigger — a fixed interval, a cron\nexpression, a daily or weekly time, or one exact date-time — and starts runs\nautomatically when the trigger fires, without anyone sending a message. Runs\nstarted by a schedule are ordinary workflow runs with the same records,\napprovals and notifications as manual ones. Entry point: the schedules panel\nto create one from an existing workflow; use it when the user asks for\nsomething to happen regularly or at a future time.\n",
  },
]

/** Directory name under the data directory the carried copies materialize in. */
export const BUILTIN_SKILLS_DIRNAME = 'skills-builtin'

/**
 * Writes every carried `SKILL.md` under `<dataDir>/skills-builtin/<id>/`
 * (only when missing or drifted — the shipped content stays authoritative)
 * and returns that directory as the `SkillService` builtin root.
 */
export function materializeBuiltinSkills(dataDir: string): string {
  const root = join(dataDir, BUILTIN_SKILLS_DIRNAME)
  for (const skill of BUILTIN_SKILLS) {
    const directory = join(root, skill.id)
    mkdirSync(directory, { recursive: true })
    const path = join(directory, 'SKILL.md')
    if (!existsSync(path) || readFileSync(path, 'utf8') !== skill.markdown) {
      writeFileSync(path, skill.markdown)
    }
  }
  return root
}

/**
 * Builtin skills root (宿主接线卡 item 1, S-08 R10): the adapters' shipped
 * directory when it serves the `SKILL.md` files (source-tree runs);
 * otherwise the carried copies materialized under the data directory, so a
 * `tsc -b` build carries the skills without an asset-copy step.
 */
export function resolveBuiltinSkillsRoot(dataDir: string): string {
  const shipped = builtinSkillsRoot()
  const complete = BUILTIN_SKILLS.every((skill) =>
    existsSync(join(shipped, skill.id, 'SKILL.md')),
  )
  return complete ? shipped : materializeBuiltinSkills(dataDir)
}
