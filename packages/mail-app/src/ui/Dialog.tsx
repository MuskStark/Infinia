import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Close } from './Icons.js'

interface DialogProps {
  title: string
  closeLabel: string
  onClose(): void
  /** The footer buttons; rendered after the body. */
  actions: ReactNode
  children: ReactNode
}

/** The modal dialog (R32: every destructive action confirms through a dialog, never a
 * native confirm). Portalled to body, Escape closes, a press on the backdrop closes. */
export function Dialog({ title, closeLabel, onClose, actions, children }: DialogProps): ReactNode {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return createPortal(
    <div className="ml-dialog-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={title} className="ml-dialog">
        <div className="ml-dialog-head">
          <span className="ml-dialog-title">{title}</span>
          <button type="button" className="ml-chip-x" aria-label={closeLabel} onClick={onClose}>
            <Close />
          </button>
        </div>
        <div className="ml-dialog-body">{children}</div>
        <div className="ml-dialog-foot">{actions}</div>
      </div>
    </div>,
    document.body,
  )
}
