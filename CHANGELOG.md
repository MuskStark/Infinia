# Changelog

Only Infinia v2 (the rebuild) is tracked here; the pre-rebuild product has no
entries. Sections are generated from Conventional-Commits release history by
`node scripts/changelog.mjs --from <rev> --to <rev> --version X.Y.Z --write`
(one `## X.Y.Z (YYYY-MM-DD)` block per release, newest first); the execution
plan remains the source of truth for scope.

## 0.1.0-alpha.3 (2026-12-31) — Alpha 3

This is Alpha 3 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Features

- agent: sub-agent model roles with cost estimates and an economy mode (df882046)
- website: redesign the home page as a canvas-first sheet (87c10ccf)

### Fixes

- scripts: check the untagged commits when the pushed base is unreachable (5fcf0473)
- ci: remove the duplicated jobs key from the store publish workflow (203a1b4d)
- infinia: wire the data import's random source and authority flag (1404efd1)
- adapters: keep file effects inside their roots and private data private (de3820d3)
- desktop: anchor the window to the child that proves the launch nonce (08cfd43f)
- cloud: trust forwarded client addresses only from configured proxies (2ac4949d)
- agent: mark machine-started turns and ask before their effects (15a52150)
- runs: make webhook deliveries and workflow runs bounded and race-free (b66dc061)
- packages: extract exactly the bytes inspection validated and keep a failed rollback coherent (26ddbb43)
- agent: judge the whole command and bind workflow runs to the session sandbox (d7d681f3)
- ci: pin every action step and take the store publish off pull requests (febd360f)
- deploy: read the release's tag and date by their REST names when mirroring (d9b7346b)

### Internal

- web: derive the usage page fixture dates from the clock (d0ad9d7d)
- release: refresh the 0.1.0-alpha.3 changelog (ec4501d9)
- release: 0.1.0-alpha.3 New Year Edition (4f3fda0b)

## 0.1.0-alpha.2 (2026-12-25) — Alpha 2

This is Alpha 2 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Features

- website: rebuild the home page in a plain, regular layout (4eea95ac)
- deploy: publish the website by pushing it to the VM and drop the deploy workflows (a0120bb3)
- website: home page built around one real-app window with 2x shots (fd03c1ae)
- qrsync: region capture with occlusion guard, leaner receive loop (f2982883)

### Fixes

- release: write the update feed step as a block command (5d4511a9)
- deploy: keep the host's bind address on a remote deploy and stop when the host env cannot be read (3dc6f625)
- deploy: run the update-feed step on every runner shell and confirm remote deploys correctly (200e2566)
- deploy: derive the cloud image's workspace packages from the dependency graph (3d8414bc)
- store: lowercase the rest of each word in title case and correct a privacy string (7bed110c)
- website: label pre-releases and refuse a backslash return path (8b938f88)
- web: repair workflow approvals, the builder save race and the workspace panel's scope (88aff041)
- qrsync: wire receive persistence and bound the assembler's inflate (8a6227be)
- infinia: run owned MCP calls on one server one at a time (2504dfa8)
- server: guard loopback deployments by Host, release SSE subscribers and fix the cloud routes (9026e3ee)
- adapters: terminate the whole process tree on Windows and count cc-only failures (6b1e0dc5)
- agent: close two command permission bypasses and harden packages, questions and data (7c2624ea)
- website: ask again for a window shot that failed to load (41b0e042)
- web: boot in the saved language and never read an unclear corner as empty (6d3c9867)
- desktop: show a real tray icon (macOS template image, colour elsewhere) (ae3e512a)

### Documentation

- describe Infinia as a complete AI workbench with flows for repetitive work (378a5a26)
- agents: say that plugins-private is its own Yarn project (622ece15)

### Internal

- release: list the alpha.2 deploy and workflow fixes in the changelog (e2424fc2)
- make two tests pass on any host and under load (f17de24a)
- release: 0.1.0-alpha.2 (36970208)
- deploy: write the updater feed address in the release workflow (3674dd53)
- plugins-private: make the private plugins their own Yarn project (3f8f7c8f)
- deploy: mirror the release installers from the release repository (015c06d2)

## 0.1.0-alpha.1 (2026-12-22) — Alpha 1

https://github.com/MuskStark/Infinia-Dev/compare/5bf224c...1139250

This is Alpha 1 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Features

- mcp: built-in Offline Transfer and Email Center Apps (dc7900b8)
- release: accept alpha versions and ship the built-in App bundles in packaged builds (057ca055)
- web,agent: workflow co-pilot that edits the canvas, immersive builder with a model picker (2ddaa83f)
- web: composer suggestions, message virtualization, sidebar search and drag reorder (a9a5de64)
- session: question descriptions, manual order, suggest and preview routes, edit attachments (be005525)
- workflow: replace the JSON editor with a visual builder (d5f7450c)

### Fixes

- mcp: stop asking for an App-initiated read on a user server (3a6d53c3)
- infinia: name the hosted web bundle in the startup lines (31202bd5)
- release: name the version when the release check runs without a tag (af58a08b)
- adapters: declare the protocol library the built-in Offline Transfer imports (37b3df84)
- desktop: stage installed packages whole so the packaged backend finds their files (bd31c331)
- agent: keep vitest out of the account package's public barrel so the packaged backend starts (cb924b8d)
- web: give two test files names that do not collide by case (a048e8d8)
- web: correct the import path of the copilot model test (d36a7ed4)
- agent: pair cancelled serial tool calls with a result in the history (b7cc4696)
- web: stop the history replay from freezing the page while it folds (ca8d28f5)
- ui: register the package as its own Tailwind source and add warning tokens (822bb8a7)

### Documentation

- specs: session ordering, suggest and preview routes, question descriptions, edit attachments (51679cc4)

### Internal

- release: boot the packaged backend outside the checkout and read each App (c03b6b84)
- release: smoke-boot the packaged backend before publishing (9f5e4ceb)
- release: build the protocol library before the built-in Apps (1ec4160b)
- release: build the built-in App bundles before packaging (16573438)
- web: wait for the send-key setting to be applied, not requested (74fd57fb)
- mail-app: give the compose tests their own draft store (db2db271)
- desktop: add a dev script that builds the workspace first and starts Electron with the inspector (9e87e61e)

## 0.1.0-preview.2 (2026-12-14) — Developer Preview 2

This is Developer Preview 2 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Features

- web: add the workflow canvas editor and the trigger UI (fa8c299b)
- workflow: add webhook triggers, schedule updates, a tool catalog and approval timeouts (25479001)
- web: align the chat UI with Cherry Studio (ca3dce6c)
- web: redraw the context usage as Cherry's composer ring (dd04ac4e)
- computer: add computer use over the upstream Cherry runtime (a2aed6e4)

### Fixes

- desktop: stage only the optional dependencies an install provides (f4809bb0)
- web: wire the streaming typewriter into assistant message bodies (31626ea3)
- deploy: offer a universal macOS build to Intel Macs on the download page (3b668daa)
- deploy: probe the mirrored installers with HEAD in the download smoke (0c2512f9)
- deploy: declare the release asset map with let so a feed without a platform map can fill it (18afdef9)

### Documentation

- specs: approve the workflow specs and define the editor, webhooks and schedule updates (7815af0d)

## 0.1.0-preview.1 (2026-12-13) — Developer Preview 1

This is Developer Preview 1 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Fixes

- release: pass the asset names with spaces to the checksum step intact (81afb96d)
- release: save the packaging caches as cross-OS archives so Linux can restore them (0bb7f20a)
- release: allow the feed and publish jobs to restore the cache saved on Windows (a41efa03)
- release: wait for the packaging caches before the feed job restores them (045ccbf3)
- release: package macOS on macos-15, whose macos-14 label GitHub no longer serves (40aad178)
- release: name the executable explicitly and call Yarn through corepack in the packaging jobs (9ed15b3f)
- release: build the desktop shell before packaging and drop the yarn cache probe in the packaging jobs (efe1988b)
- ci: retry transport failures on the store's catalog read and await the refetch in a settings test (1595af05)
- ci: gate the store dry-run on the self-hosted variable (e6767951)
- ci: cache instead of artifacts in the release workflow, skip the download smoke before the first release (1fd8c27c)
- ci: no package-manager cache in the release jobs that run plain Node scripts (b2b8b9e4)
- ci: retry the smoke probes with a longer timeout (5170b45a)
- ci: disable the package-manager cache in the Node setup of the deploy workflow (494aa104)
- ci: no package-manager cache for the Node setup on the VM runner (764de236)
- ci: carry the cloud image between jobs in the Actions cache (bcd880ca)

### Internal

- release: prerelease versions, the promote workflow and self-hosted production jobs (50a02cb5)
- initial commit (adda9cb3)
