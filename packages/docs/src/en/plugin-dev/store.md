---
title: Plugin store
audience: end-user
order: 5
---

The plugin store collects free, installable plugin packages — MCP servers, skills or both in one `.ipk`. Browsing and installing need no account; publishing needs one (see [Account](../configuration/account)).

## What the store verifies

The store's catalog is a single document listing every listed package, its metadata and versions. The app does not just download it — it checks it:

- The catalog arrives **signed** (Ed25519). The signature must verify against a key in your trust table, and a key you have never trusted is rejected — an unsigned or foreign-signed catalog is never shown.
- Package downloads are checked **byte-for-byte** against the SHA-256 recorded in that signed catalog, so what lands on disk is exactly what was listed.
- The verified copy is kept locally. When the store is briefly unreachable, the app keeps browsing from the last verified copy and marks it as possibly outdated; a failed refresh never deletes it.
- Refreshes happen at most once a minute while you browse; between them, every store view reads the verified snapshot. A package published right now appears at the next refresh, not instantly.

Trust is configured in [Store settings](#store-settings) — empty by default, which trusts the official service's key.

## Using the store page

Open **Plugins** in the navigation bar. The page is two columns:

- The left column, **Resource type**, filters what you see, each entry with a count: **All**, **MCP servers** (packages that contain at least one server), **Skills** (packages that contain at least one skill) and **Installed**. Below the type list sits a link to the [extensions overview](#installed-view-and-the-extensions-page).
- The right column starts with a search box (matches id, name, summary and tags), the **Install from file…** button for local packages and the gear button **Store settings**. Below them, category pills — starting with **All** — narrow the grid further: productivity, developer tools, writing, data, media, other.

## Package cards and details

Each card shows an icon, the package name, a one-line summary and a footer line in the form "publisher · vVersion · N downloads". Cards are ordered by download count; every publisher's counter grows with each successful install by any user. The action button on the right reflects the state:

- **Install** — not installed yet.
- **Update** — a newer version is available than the one installed.
- **Installed** — the installed version is the newest; not clickable.
- **Local** — installed from a local file, so the store has nothing to offer; not clickable.

Clicking a card opens the detail dialog with four sections:

- **Overview** — the package's description as Markdown.
- **Required permissions** — one row per permission with a **Required** tag: "Runs local programs" and "Connects to network services" (what they mean is explained in [Installing plugins](installing#the-two-step-confirmation)); a package with neither shows "This plugin needs no permissions."
- **Contents** — how many MCP servers and skills the package adds, e.g. "Includes 1 MCP server and 2 skills." The signed catalog carries only the per-version counts; the names and their switches are on the [Extensions page](#installed-view-and-the-extensions-page) once the package is installed.
- **Versions** — the most recent versions with date and changelog, newest first (the catalog keeps at most the 20 most recent per package).

The dialog's footer states the source: "From the Infinia store · signature verified".

## Installed view and the extensions page

The **Installed** type shows one row per installed package: version, how many servers and skills it added, when it was installed, a source tag (**Store** or **Local**), an **Update** button when a newer version exists and **Uninstall** — which asks for confirmation first. An empty list shows "No plugins installed yet" with a **Browse store** button.

The **Extensions** link under the type column opens a different view: every MCP server and skill the app currently loads — from store packages, local packages and development registrations — each with its own switch. Rule of thumb: the store's Installed view manages whole packages; the extensions page manages the individual servers and skills inside them. What to check after an install is described in [Acceptance and diagnostics](acceptance-and-errors).

## Store settings

The gear button opens **Store settings**. It holds the same three fields as the account page's [cloud service card](../configuration/account#self-hosting-the-cloud-service-card) — server address, allow private network addresses, store public keys — because the store and the account service share one origin and one configuration. Saving refreshes the catalog immediately.

Change these only when you self-host the cloud service or develop against one; otherwise keep everything empty and the official service and its key are used. Pointing the app at your own deployment is covered in [the cloud commands](../cli/cloud).

## When the store cannot connect

If no verified catalog copy exists yet — the very first fetch failed or a signature did not verify — the grid shows "Not connected to the plugin store yet" with a **Retry** button. Work through the usual causes:

- wrong server address, or the service is down — check **Store settings**;
- the service runs on a loopback or private address (self-hosting) — turn on **Allow private network addresses**;
- the catalog signature does not verify against your trust table — the deployment prints its public key when `infinia cloud serve` starts, and `infinia cloud keys show` prints it again; put it into **Store public keys**.

Once a verified copy exists, failures degrade gracefully: the catalog keeps working from the last verified copy, and the next successful refresh replaces it.
