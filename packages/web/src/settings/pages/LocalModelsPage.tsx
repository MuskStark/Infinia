// 本地模型 placeholder (card U1, specs/web/SPEC.md R72): local model
// downloads have no Infinia backend yet — the honest card stands in.
import type { ReactNode } from 'react'

import { PlaceholderCard } from './PlaceholderCard.js'

export function LocalModelsPage(): ReactNode {
  return <PlaceholderCard pageId="localModels" titleKey="app.settings.nav.localModels" />
}
