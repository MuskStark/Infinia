// 统一网关 placeholder (card U1, specs/web/SPEC.md R72): the unified gateway
// feature does not exist in this repo yet — the honest card stands in.
import type { ReactNode } from 'react'

import { PlaceholderCard } from './PlaceholderCard.js'

export function ApiGatewayPage(): ReactNode {
  return <PlaceholderCard pageId="apiGateway" titleKey="app.settings.nav.apiGateway" />
}
