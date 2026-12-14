---
title: Desktop
audience: end-user
order: 1
---

The desktop application wraps the same backend and interface as the browser version and adds the operating-system integration: automatic backend management, native notifications, the system tray, unread badges and auto-update.

- Install per platform and what the shell does at startup — this page.
- How updates are checked, downloaded and installed, and what happens on failure — [Updates](updates).
- Titlebar, tray and the per-platform differences, including desktop vs browser — [Platforms and differences](platforms).

## What the shell does

At startup the shell starts the backend as a child process and waits for its health check (with a timeout) before showing the window; a failed start is shown in the interface with the reason and a retry button. The access token is handed to the web layer once over an internal bootstrap channel — it is never written to disk or embedded in URLs. Closing the window exits the application together with the backend; there is no close-to-tray mode.

## Install

Installers are published for Windows, macOS and Linux on the release page. Setup stays local: first launch lands directly in the three-step wizard from [First-time setup](../quick-start/first-setup), because the desktop app shares the browser's data directory layout. Moving between desktop and browser on the same machine keeps every session. Signing in to an Infinia account is optional — local features work without it, and it is only needed to publish to the [plugin store](../plugin-dev/store) (see [Account](../configuration/account)).
