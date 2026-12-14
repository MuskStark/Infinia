---
title: Publishing plugins
audience: plugin-author
order: 7
---

Publishing puts your `.ipk` in the plugin store so every user can find, install and update it. Publishing is self-service: listing is immediate, and the store operator can suspend a package that misbehaves.

## Who can publish

- You need an Infinia account with a **verified email address**; then enable the publisher capability in the account center on the website (one press, and it stays on).
- Without a verified address the switch refuses; verify first — see [Account](../configuration/account).
- The **verified** badge on a publisher marks packages published by the official team. Your packages show your display name without the badge — that is expected and does not affect listing.

## Creating the package on the website

In the account center, create a package. The id is the anchor of everything else — versions, download counts and installed copies all key on it:

- **id** — `app.infinia.` followed by lowercase letters, digits and dashes, starting with a letter or digit, at most 63 characters after the prefix. Globally unique across the store — creation fails if another package already holds it. Every version you upload must carry a manifest whose id equals it (see [Package format](package-format)).
- **name** — 1–80 characters; **summary** — 1–200 characters, the one-liner shown on cards.
- **description** — up to 20,000 characters of Markdown, shown as the Overview in the detail dialog.
- **category** — one of productivity, developer-tools, writing, data, media, other.
- Optional: an **icon** (exactly one emoji character), up to 8 **tags** (lowercase letters, digits and dashes, up to 24 characters each), and **homepage** / **repository** links (https only).

Everything except the id can be edited later.

## Uploading a version

Upload the `.ipk` built by the local tool chain (see [the command chain](commands)). The server inspects it again before accepting:

- at most 20 MiB per file;
- a valid ZIP container with at most 2,000 entries, at most 10 MiB per entry and 50 MiB unpacked, no symlinks or encrypted entries, no paths that leave the package;
- a valid manifest, and every declared entry file and skill directory actually present;
- a **changelog** per version (optional, up to 4,000 characters), shown in the detail dialog's version list.

Version numbers must be unique within your package — including withdrawn ones, so a withdrawn version keeps its number reserved. Every accepted version records its SHA-256 checksum and size in the account center's version list — the same values clients verify against. In the catalog, versions sort by semantic version and the highest non-withdrawn one is offered as the latest.

Server entries that declare `env` are rejected in this version; keep configuration in the entry script instead.

## Publish, unpublish and withdraw a version

- **Publish** lists the package in the catalog. It needs at least one non-withdrawn version. There is no review step — the listing is visible to users immediately.
- **Unpublish** returns the package to draft: the catalog drops it at the next refresh, new installs become impossible, installed copies keep working. Use it while reworking the package or pulling it temporarily.
- **Withdraw** (`yank`) one version: it is no longer offered as the latest and cannot be newly installed; its download link refuses new downloads, while installed copies are not touched and not removed. Use it for a broken release — then either fix forward with a new version (the withdrawn number stays reserved) or restore the version if withdrawing was a mistake.

## Suspension and reinstatement

The store operator can **suspend** a package. Suspended means: the catalog drops it at the next request, and you cannot publish or upload versions while it lasts; installed copies keep working. After reinstatement the package returns to draft, and you publish it again from there. On the official service, contact the support address shown on the website; on a self-hosted store, its operator configures that address.

## Pre-publish checklist

1. `infinia validate` on the source directory prints `ok`.
2. Install the built `.ipk` fresh ([Installing plugins](installing)) and walk the acceptance checklist in [Acceptance and diagnostics](acceptance-and-errors).
3. The version is bumped (three-part semantic version) and the changelog says what changed.
4. The manifest id equals the package id on the website.
5. Name, summary, description, category, tags and icon are filled in — they are everything users see before installing.
6. The permissions are what the package genuinely needs: they derive from the manifest (a `stdio` server means "runs local programs", an `http`/`sse` server means "connects to network services", a pure-skill package has none). Fewer transports, smaller trust decision for the user.
7. No server entry carries `env`.
