/*
 * A collapsible section of the settings body (card E3 items 8–9 and the
 * settings drawer's Advanced): a native details/summary pair styled with the
 * app's tokens. The open attribute is set once on mount (when defaultOpen)
 * and afterwards belongs to the user — re-renders never collapse it.
 */
import { useEffect, useRef, type ReactNode } from 'react'

export function CollapsibleSection({
  title,
  testId,
  defaultOpen = false,
  children,
}: {
  title: string
  testId?: string
  defaultOpen?: boolean
  children: ReactNode
}): ReactNode {
  const ref = useRef<HTMLDetailsElement | null>(null)
  useEffect(() => {
    if (ref.current !== null && defaultOpen) ref.current.open = true
  }, [defaultOpen])
  return (
    <details ref={ref} data-part="collapsible" data-testid={testId} className="border-t border-[color:var(--border)] pt-2">
      <summary
        className="flex cursor-pointer list-none items-center gap-1 text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)] hover:text-[color:var(--text)]"
        data-part="collapsible-summary"
      >
        <span aria-hidden className="text-[color:var(--text-3)]">
          ▸
        </span>
        {title}
      </summary>
      <div className="mt-2 flex flex-col gap-2" data-part="collapsible-body">
        {children}
      </div>
    </details>
  )
}
