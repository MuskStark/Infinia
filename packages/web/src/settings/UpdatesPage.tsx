// The 更新 section (F4.10): the shared four-state update panel. 关于 carries
// the same panel beside the license rows. No in-page heading (R87, card U5)
// — the nav already says where you are.
import type { ReactNode } from 'react'

import { ContentColumn } from '../app/ContentColumn.js'
import { UpdatePanel } from './UpdatePanel.js'

export function UpdatesPage(): ReactNode {
  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 768px column (the old max-w-[720px]/mt-4 wrappers are
    // gone).
    <ContentColumn data-part="settings-column" data-page="settings-updates" width="form">
      <UpdatePanel />
    </ContentColumn>
  )
}
