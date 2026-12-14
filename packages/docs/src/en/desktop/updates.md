---
title: Updates
audience: end-user
order: 2
---

## Check and download

The desktop shell checks for a newer version when you ask it to (tray menu or the About page) and then downloads it in the background. The About page shows the four visible states as it goes: not checked, checking, downloading (with progress), ready — or failed. When the server reports an update it always names a version newer than the one you run; "already up to date" simply shows nothing to install.

## Install and restart

Pressing install hands over to the updater, which quits the application, installs and restarts it. A fresh start reports itself as idle, so the state machine reads naturally around the restart. Installing is refused unless a downloaded update is actually ready — there is no half-applied state.

## Failure and rollback

A failed check or download leaves the current version running untouched; you can retry from the same button. If an install fails, the old version remains in place and usable, and the interface reports the failure. The Linux build does not ship the auto-updater at all — it is a per-distribution package, updated by your system's package manager (the shell hides the update controls there).

The browser has no update story of its own: it always talks to whatever server version is currently running, and the update controls are hidden accordingly.
