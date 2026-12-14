// 渠道 placeholder (card U1, specs/web/SPEC.md R72): Cherry's channel
// integrations (Feishu/Telegram/…) do not exist in this repo yet.
import type { ReactNode } from 'react'

import { PlaceholderCard } from './PlaceholderCard.js'

export function ChannelsPage(): ReactNode {
  return <PlaceholderCard pageId="channels" titleKey="app.settings.nav.channels" />
}
