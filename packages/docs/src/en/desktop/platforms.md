---
title: Platforms and differences
audience: end-user
order: 3
---

## Titlebar

macOS keeps the system traffic-light buttons with a compact inset titlebar. Windows and Linux draw their own window controls in the interface, which is why the layout reserves a slightly taller strip there. Functionally the three platforms are equal: same tabs, same shortcuts, same panels.

## Tray and unread badges

The tray (menu bar on macOS) shows the application icon with a menu: open the window, check for updates, quit. Unread notifications surface as a badge — on macOS on the Dock icon, on Windows and Linux on the tray icon and its tooltip. Clicking through clears the badge like reading the notification does.

## Desktop vs browser

- **File pickers** — the desktop picks directories natively (used for the workspace binding and the data-directory change); the browser falls back to typed paths where a picker is unavailable.
- **Notifications** — the desktop delivers native system notifications with the tray/badge integration; the browser shows in-app toasts only.
- **Updates** — update check, download and install exist only in the desktop shell; see [Updates](updates).
- **Clipboard and files** — the desktop exposes text and image clipboard access and reveals folders in the OS file manager; the browser keeps to what the sandbox allows.
- **Everything else** — sessions, permissions, MCP, skills, workflows and usage are identical, because both front ends talk to the same server and event stream.

If two interfaces are open at once (desktop and browser), they stay consistent through the server's event stream; the backend remains a single process bound to loopback.
