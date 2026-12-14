// Notifications-page wiring strings (specs/web R87 〔2026-12-13 补〕) — split
// from the base bundle so every locale file stays under the 500-line rule;
// locales/en.ts merges this into the default export.
const notificationsExtEn = {
  'app.settings.notifications.center.systemTip': 'When off, approvals and run failures stop being recorded.',
  'app.settings.notifications.center.usageTip': 'When off, no usage reminders are produced.',
  'app.settings.notifications.popups.masterTip': 'Master switch: no system popups for completion, usage or updates while off.',
  'app.settings.notifications.popups.masterRequired': 'Turn on system popups first.',
}

export default notificationsExtEn
