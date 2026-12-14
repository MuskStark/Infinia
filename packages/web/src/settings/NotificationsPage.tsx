// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the page composes Cherry
// Studio's NotificationSettings cards (adapted per card in
// settings/notifications/**) over the Infinia tokens, and since card U11 a
// page-tail "Infinia" card carries the two old F4.8 popup toggles Cherry has
// no row for.
/*
 * Notification settings (card U6, specs/web/SPEC.md R87): Cherry Studio's
 * NotificationSettings page 1:1 — three cards, no in-page title (R85's
 * rule). 〔2026-12-13 补 · 用户令「灰色设置全部可调」〕every remaining row is
 * wired to the settings document's `ext.notifications` group (specs/settings
 * R40); the rows gating features Infinia lacks (官方 / 备份 / 知识库 /
 * 小程序通知) are retired from the cards. The NotificationsInfiniaCard
 * appended at the end (card U11) re-homes this project's own popup toggles
 * (`notifications.approvalWaiting` / `notifications.runFailed`), which gate
 * the desktop pops from DesktopIntegration. The cards live in
 * settings/notifications/**.
 */
import type { ReactNode } from 'react'

import { ContentColumn } from '../app/ContentColumn.js'
import { NotificationsInfiniaCard } from './notifications/infiniaCard.js'
import { NotificationCenterCard, NotificationPopupsCard, NotificationUsageCard } from './notifications/notificationCards.js'

export function NotificationsPage(): ReactNode {
  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 768px column; cards stack 28px apart.
    <ContentColumn data-part="settings-column" data-page="settings-notifications" width="form" gap="cards">
      <NotificationCenterCard />
      <NotificationUsageCard />
      <NotificationPopupsCard />
      <NotificationsInfiniaCard />
    </ContentColumn>
  )
}
