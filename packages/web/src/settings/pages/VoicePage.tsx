// 语音 placeholder (card U1, specs/web/SPEC.md R72): speech recognition and
// text-to-speech settings have no Infinia backend yet.
import type { ReactNode } from 'react'

import { PlaceholderCard } from './PlaceholderCard.js'

export function VoicePage(): ReactNode {
  return <PlaceholderCard pageId="voice" titleKey="app.settings.nav.voice" />
}
