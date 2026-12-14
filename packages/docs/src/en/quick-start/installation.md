---
title: Install and launch
audience: end-user
order: 2
---

There are two ways to run Infinia. They share the same backend and the same data directory; pick one per machine.

## Desktop app

Download the installer for your platform (Windows, macOS or Linux) from the release page, install it and start the app. The desktop shell:

- starts the backend automatically as a child process and waits for its health check before opening the window;
- keeps the access token out of the interface — the shell hands it to the web layer over a one-time bootstrap channel;
- adds auto-update, the system tray menu and native notifications (see [Desktop](../desktop/index)).

## Server with the web bundle

If you want the browser instead, run the server with the web bundle:

```sh
infinia serve --web
```

The command composes the whole stack: API, event stream and the built web application on one loopback port (default 24058). Open the printed URL in a browser. If the web bundle has not been built, the server starts API-only without complaining — pass `--web` again after building it.

Useful flags when launching by hand: `--port` (1–65535), `--host` (default 127.0.0.1, loopback only), `--data-dir`, `--workspace`. All of them have environment-variable equivalents listed in [Environment variables](../configuration/environment). The full flag table lives in [serve](../cli/serve).

Both paths store everything under the same [data directory](../configuration/settings-and-data), so you can switch between desktop and browser without losing sessions.
