// 智能体服务 placeholder (card U1, specs/web/SPEC.md R72): the nav row
// carries Cherry's Beta badge; the page itself is the honest empty card
// until agent hosting lands.
import type { ReactNode } from 'react'

import { PlaceholderCard } from './PlaceholderCard.js'

export function AgentServicePage(): ReactNode {
  return <PlaceholderCard pageId="agentService" titleKey="app.settings.nav.agentService" />
}
