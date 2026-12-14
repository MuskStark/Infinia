# NOTICE

Infinia is licensed under the GNU Affero General Public License, version 3 (see `LICENSE`).

## Upstream code

- **Cherry Studio** — https://github.com/CherryHQ/cherry-studio, commit `d8130a121a27e6cab56139b4d9b5ea42b7b25cca`.
  - `vendor/cherry-ui` is its `packages/ui` component library, licensed **MIT** (see `vendor/cherry-ui/LICENSE`). It is vendored unmodified except for the `scripts` section of its `package.json`, which was rewritten to run under Yarn.
  - The provider-settings UI (the `packages/web/src/settings/providers/` page, list/editor/model panes, sync preview and health check) and the provider icons (`packages/ui/src/provider-icon.tsx`, backed by `vendor/cherry-ui` provider icons) were **ported/adapted from Cherry Studio**: the renderer code is **AGPL-3.0**, the icons are **MIT** and derive from lobe-icons (see `vendor/cherry-ui/licenses/lobe-icons.txt`).
  - The desktop-style UI shell and pages (settings window chrome, grouped navigation with search, appearance page, default-model page, main chat title band, session list rows, chat header, empty state and session details card under `packages/web/src`) follow its renderer (AGPL-3.0); files adapted from it carry the same notice and are listed in `third_party/port-manifest.json`.
  - Every ported file keeps this notice, is marked `Modified by Infinia`, and is listed with its upstream source path in `third_party/port-manifest.json`.

## Architecture reference

- **ZCode** (zai-org/ZCode) — licensed **Apache-2.0**. Its layered architecture and design ideas are studied as a reference (recorded in `third_party/port-manifest.json`); one file adapts code from it — `packages/adapters/src/chat/stream-idle-timeout.ts`, marked MODIFIED in its header.

## Third-party dependencies

Chat transport and model catalog runtime dependencies (2026-12-03):

- `ai` 6.0.193 and `@ai-sdk/openai-compatible` / `@ai-sdk/openai` / `@ai-sdk/anthropic` / `@ai-sdk/google` (with their `@ai-sdk/provider*` support packages) — **Apache-2.0**, Vercel.
- `@cherrystudio/provider-registry` 0.9.0 — **MIT**, Cherry Studio.

The full generated inventory (licences of every lockfile package) is in
`THIRD-PARTY-NOTICES.md` (generated from the lockfile by `scripts/third-party-inventory.mjs`).
