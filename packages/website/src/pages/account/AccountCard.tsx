import type { ReactNode } from 'react'

import { Card } from '../../components/ui.js'

/**
 * The shell of every account-center card (specs/website R20): the shared
 * card look with an 18px / 600 title and the content 16px below it. The
 * `data-part` attribute marks the five cards for the spec's structural
 * examples (E15).
 */
export function AccountCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section data-part="account-card" className="min-w-0">
      <Card>
        <h2 className="mb-4 text-lg font-semibold text-[color:var(--text)]">{title}</h2>
        {children}
      </Card>
    </section>
  )
}
