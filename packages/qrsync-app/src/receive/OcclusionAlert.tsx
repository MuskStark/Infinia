import type { ReactNode } from 'react'
import { Alert } from '../ui/Icons.js'
import type { Dictionary } from '../i18n/zh.js'

/** R14 (revision 2026-12-22): the capture answer says the main window covers
 *  the recognition region — offers to hide it so the QR stream becomes
 *  visible. The alert goes away by itself once a frame answers occluded:false
 *  (the window is hidden, or the user moved it). */
export function OcclusionAlert({ dict, onHide }: { dict: Dictionary; onHide: () => void }): ReactNode {
  return (
    <p className="qs-alert" role="alert">
      <Alert />
      <span>{dict['recv.windowOccluded']}</span>
      <button type="button" className="qs-mode" style={{ marginLeft: 'auto' }} onClick={onHide}>
        {dict['recv.hideWindowContinue']}
      </button>
    </p>
  )
}
