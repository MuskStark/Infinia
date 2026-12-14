---
title: Account
audience: end-user
order: 5
---

An Infinia account is a cloud identity tied to your email address. It is optional: Infinia is a local-first workbench, and every local feature — sessions, providers, skills, workflows — works without signing in.

## What the account is for

Signing in adds exactly the things the local app cannot do on its own:

- **Publishing to the plugin store.** Only signed-in users can publish, and a publisher needs a verified email address — see [Publishing plugins](../plugin-dev/publishing).
- **Device management.** See every device you signed in from, and revoke one from anywhere.
- **A stable identity.** Your display name and avatar appear on the packages you publish.

Everything else stays local. Browsing and installing from the [plugin store](../plugin-dev/store) does not require an account. If the cloud service cannot be reached while you are signed in, the app keeps running with the last synced profile and tells you so — local features are never affected.

## How sign-in works

Open **Settings → Profile** and press **Sign in to your Infinia account**. The app never shows a password field. Instead it opens your system browser on the account portal:

1. The browser shows the authorization page; sign in there, or register a new account first.
2. Approve the request on the web page.
3. The browser hands the approval to a local address the app is listening on; the app completes the sign-in by itself, and the web page tells you to return to Infinia.

The approval grants exactly one scope — your account: profile, publisher status and the device list; nothing else on the cloud is reachable with it. The portal session in your browser outlives the app's sign-in and lasts 14 days, so signing in on a new device usually takes a single approval click instead of typing the password again.

While the app waits, the account card shows **Waiting for authorization…** with a hint that the browser has been opened. From there:

- **Reopen authorization page** opens the same page again if you closed the tab.
- **Cancel** stops the attempt and returns you to signed-out.
- Denying on the web page does the same as cancelling; left alone, the attempt times out after five minutes.
- A wrong or stale callback is ignored — it can neither complete nor break a pending sign-in.
- Repeated failed sign-ins on the portal lock the address-and-email combination for a while — wait instead of retrying in a loop.

The avatar on the navigation rail — at the bottom on macOS, at the top everywhere else — has the same shortcuts: hovering it opens a small card with **Sign in to your Infinia account** when signed out, or **Sign out** when signed in; clicking it always opens the profile page.

## Devices

Press **Open account center in browser** on the profile card to see the devices you signed in from: each device's name, when it was last seen, and which session belongs to the current browser. Removing a device revokes its session; the app on that device signs out on its next token refresh. Device names come from the sign-in itself, so to rename a device, remove it and sign in again. The list counts app sign-ins only — your browser session on the account portal is not a device.

Signing out — the **Sign out** button on the profile card, or the avatar card — affects only that one device: it deletes the local credentials file and revokes its refresh token, while your other devices and your browser session stay signed in.

## Password and email

- Passwords are 8–128 characters and must not be your email address.
- **Change the password** in the account center. Every other session is signed out; the browser you changed it from stays signed in.
- **Forgot the password?** Start from the sign-in page on the portal. A reset link arrives by email and is valid for 30 minutes; confirming the reset signs out every session on every device.
- **Verify the email** from the account center; the link in the mail is valid for 24 hours. A verified address is required before you can become a publisher. On a deployment without a mail service — common when self-hosting — new accounts count as verified from registration, and the verification and reset flows are unavailable.

## Self-hosting: the cloud service card

The **Cloud service** card on the profile page points the app at a different server for accounts and the store. Three fields, shared with the in-app [store settings](../plugin-dev/store#store-settings):

- **Server address** — the cloud origin, for example `https://infinia.app` or your own deployment at `http://127.0.0.1:24180`. Leave it empty to use the official service; the environment variable `INFINIA_CLOUD_URL` supplies the default while the field is empty (see [Environment variables](environment)).
- **Allow private network addresses** — off by default. The app refuses any request to loopback or private-network addresses otherwise, so pointing it at a self-hosted service on `127.0.0.1` or inside your LAN requires this switch.
- **Store public keys** — the trust table for catalog signatures, written as JSON: `{"<key id>":"<base64 public key>"}`. Empty means the official default.

Press **Save** to apply; the store re-fetches its catalog against the new origin right away. Running your own server is described in [the cloud commands](../cli/cloud).

## What stays on your machine

- Account material lives in exactly one file: `<dataDir>/account/credentials.json`, encrypted with AES-256-GCM; the encryption key sits next to it as `account/.key`. Both files carry `0600` permissions, readable only by your user.
- Your password is never stored on the machine, and the server keeps only a salted hash of it. There is no in-app password box anywhere — the password is typed only on the portal page in your system browser.
- Access and refresh tokens never appear in the interface. Signing out deletes the credentials file and asks the server to revoke the session; the file is also deleted when the server rejects a refresh — for example after a password reset.
- Nothing else travels through the account: sessions, settings and projects are not synced.
