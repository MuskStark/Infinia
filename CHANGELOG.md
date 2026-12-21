# Changelog

Only Infinia v2 (the rebuild) is tracked here; the pre-rebuild product has no
entries. Sections are generated from Conventional-Commits release history by
`node scripts/changelog.mjs --from <rev> --to <rev> --version X.Y.Z --write`
(one `## X.Y.Z (YYYY-MM-DD)` block per release, newest first); the execution
plan remains the source of truth for scope.

## 0.2.0-alpha.5 (2026-12-21) — Alpha 5

This is Alpha 5 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Fixes

- learning-app: load the course list again once the App becomes configured (224937f6)

## 0.2.0-alpha.4 (2026-12-21) — Alpha 4

This is Alpha 4 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Features

- mcp: built-in Learning Progress App, read-only (cc773f04)

### Fixes

- infinia: name the hosted web bundle in the startup lines (31202bd5)
- release: name the version when the release check runs without a tag (af58a08b)

### Internal

- release: require the Learning Progress server and App in the packaged smoke (ae52b21c)

## 0.2.0-alpha.3 (2026-12-21) — Alpha 3

This is Alpha 3 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Fixes

- adapters: declare the protocol library the built-in Offline Transfer imports (37b3df84)

### Internal

- release: boot the packaged backend outside the checkout and read each App (c03b6b84)

## 0.2.0-alpha.2 (2026-12-21) — Alpha 2

This is Alpha 2 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Fixes

- desktop: stage installed packages whole so the packaged backend finds their files (bd31c331)
- agent: keep vitest out of the account package's public barrel so the packaged backend starts (cb924b8d)

### Internal

- release: smoke-boot the packaged backend before publishing (9f5e4ceb)

## 0.2.0-alpha.1 (2026-12-21) — Alpha 1

This is Alpha 1 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.

### Features

- mcp: built-in Offline Transfer and Email Center Apps (dc7900b8)
- release: accept alpha versions and ship the built-in App bundles in packaged builds (057ca055)
- web,agent: workflow co-pilot that edits the canvas, immersive builder with a model picker (2ddaa83f)
- web: composer suggestions, message virtualization, sidebar search and drag reorder (a9a5de64)
- session: question descriptions, manual order, suggest and preview routes, edit attachments (be005525)
- workflow: replace the JSON editor with a visual builder (d5f7450c)

### Fixes

- agent: pair cancelled serial tool calls with a result in the history (b7cc4696)
- web: stop the history replay from freezing the page while it folds (ca8d28f5)
- ui: register the package as its own Tailwind source and add warning tokens (822bb8a7)

### Documentation

- specs: session ordering, suggest and preview routes, question descriptions, edit attachments (51679cc4)

### Internal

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
