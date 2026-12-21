/*
 * The builder page (ui-workflow R41, immersive): no app shell renders around
 * it, so this is the window's content — the toolbar (the window's first row,
 * see BuilderToolbar) over a relative stage that fills the rest. The canvas
 * is the stage's background; the floating panels and the AI 对话框 hover
 * above it. Nothing scrolls of its own: the canvas pans.
 *
 * Mounting the page remembers the workflow for the 「工作流」 entry (R40).
 */
import { useEffect, type ReactNode } from 'react'

import { writeLastOpened } from '../lastOpened.js'

export interface BuilderShellProps {
  workflowId: string
  toolbar: ReactNode
  children: ReactNode
}

export function BuilderShell({ workflowId, toolbar, children }: BuilderShellProps): ReactNode {
  // Remembered for the 「工作流」 entry, which reopens this canvas (R40).
  useEffect(() => {
    writeLastOpened(workflowId)
  }, [workflowId])

  return (
    <div data-page="workflow-builder" className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
      {toolbar}
      <div data-part="builder-stage" className="relative min-h-0 min-w-0 flex-1">
        {children}
      </div>
    </div>
  )
}
