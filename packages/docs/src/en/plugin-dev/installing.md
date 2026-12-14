---
title: Installing plugins
audience: end-user
order: 6
---

A plugin reaches your machine from one of two sources: the [plugin store](store), or a local `.ipk` file. Both go through the same two-step confirmation, and both can be undone cleanly.

## The two-step confirmation

Installing is deliberately two steps, in the same dialog:

1. **Preview.** The app downloads the package (or reads the local file) and inspects it — nothing is written yet. The dialog switches to a confirmation panel titled **Before you install, confirm**: the required permissions, and one line naming what will be added, for example "2 MCP servers and 1 skill will be added."
2. **Confirm.** **Confirm install** (or **Confirm update**) performs the installation; **Cancel** discards it. While the install runs, the button is disabled; a failure is reported in place, without losing the dialog.

The preview and its download are cached briefly, so confirming does not download the same bytes twice. For a local file the preview also states what the app read from it: the package id, name and version, its permissions, how many servers and skills it contains, and its size — enough to judge it before trusting it.

## What the permissions mean

Permissions are derived from what the package contains — they cannot be claimed by the author:

- **Runs local programs** — the package has at least one `stdio` server. Such a server is a program that runs on your machine, with your user's rights, for as long as it is enabled. This is the stronger of the two permissions: treat it as trusting the author's code.
- **Connects to network services** — the package has at least one `http` or `sse` server, which contacts services over the network. The risk is limited to what that network service sees and returns.

A package with only skills has neither permission — skills are prompt text, not programs.

## Installing from a local file

**Install from file…** opens a file picker for `.ipk` files. The flow is the same as a store install, with two differences:

- The confirmation panel adds a warning: **"This is a local package not verified by the store. Make sure you trust where it came from."** The footer reads "From a local file" instead of the verified-store note.
- There is no signed catalog to compare against — that byte-for-byte check is the store's job. With a local file, your confirmation is the only gate, which is exactly why the warning exists.

The picker must yield a real file path; in a plain browser host (no filesystem access) the button does nothing.

## Where to find what you installed

- Each MCP server appears in the server list named "<package name> · <server name>", enabled by default. Its entry points into the installed copy, not your source directory.
- Each skill appears in the skill list under an id derived from the package and the skill directory, and toggles like any other skill.
- The [extensions overview](acceptance-and-errors) is the single place to verify both; the [store's Installed view](store#installed-view-and-the-extensions-page) lists the package itself.
- Everything is installed into the app's data directory — never into your projects. Uninstalling removes exactly that copy.

## Updates and uninstalling

- **Updates** apply to store packages only. The Installed view and the package card show **Update** when the catalog lists a higher version; updating goes through the same preview and confirmation. Local packages never check for updates.
- Your choices survive updates: servers that keep the same name keep their enabled or disabled state, and so do skills.
- There is no package-level on/off switch: to stop using a package without uninstalling it, disable its servers and skills individually — that is reversible, unlike uninstalling.
- **Uninstall** asks for confirmation ("Uninstall {name}?" — "This also removes the MCP servers and skills it added."). It removes exactly what the package added: its server entries and its installed skill directories. Your own servers, your own skills and development registrations are untouched, and no account or network call is involved.
- A version the author has withdrawn can no longer be newly installed; installed copies keep working until you update or remove them yourself.

## When an install fails

- **Integrity check failed** — the downloaded bytes do not match the signed catalog entry, usually a corrupted download. Retry; if it persists, refresh the catalog from [the store](store).
- **Version conflict** — that exact version is already installed. Install the newer version instead, or uninstall first if you truly need the same one again.
- **Conflict with a development registration** — the package id is registered for local development with `infinia dev`; the host loads it from your source directory and refuses to shadow it. Remove the registration (see [the command chain](commands#infinia-dev)) to install the store version.
- **Package rejected** — over 20 MiB, too many entries, a path that leaves the package, a symlink or encrypted entry, or a server entry carrying environment variables (not supported in this version). The packaging rules live in [Package format](package-format).
