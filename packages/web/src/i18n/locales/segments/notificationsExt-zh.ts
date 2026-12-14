// Notifications-page wiring strings (specs/web R87 〔2026-12-13 补〕) — split
// from the base bundle so every locale file stays under the 500-line rule;
// locales/zh.ts merges this into the default export.
const notificationsExtZh = {
  'app.settings.notifications.center.systemTip': '关掉后，审批等待与运行失败不再写入通知中心。',
  'app.settings.notifications.center.usageTip': '关掉后不再产生用量提醒。',
  'app.settings.notifications.popups.masterTip': '总开关：关掉后回合完成、用量与更新都不再弹系统通知。',
  'app.settings.notifications.popups.masterRequired': '需要先打开系统弹窗。',
}

export default notificationsExtZh
