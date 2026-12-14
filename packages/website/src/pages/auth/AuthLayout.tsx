import type { ReactNode } from 'react'

import { BUTTON_DEFAULT_CLASS, Card, Field, Notice } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { Link, useDocumentTitle } from '../../lib/router.js'

/*
 * The account portal's frame (specs/website R14): the fixed header's offset,
 * a centred column, and a 400px card holding the logo, the title, the
 * description and the form. The switch line lives under the card. The
 * authorize page (R19) reuses the shell with its own, wider card.
 */

/** The offset column every portal page sits in (R14: 96px / 16px / 64px under the header). */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="pt-[72px]">
      <div className="flex flex-col items-center px-4 pb-16 pt-24">{children}</div>
    </div>
  )
}

/** An empty offset container rendered while a redirect replaces the page. */
export function AuthEmpty() {
  return <div className="pt-[72px]" />
}

interface AuthLayoutProps {
  titleKey: keyof Messages
  descriptionKey?: keyof Messages
  /** The switch line under the card, already translated. */
  footer?: ReactNode
  children: ReactNode
}

/** Logo, title and description above a 400px card (R14); the children fill the card. */
export function AuthLayout({ titleKey, descriptionKey, footer, children }: AuthLayoutProps) {
  const { t } = useI18n()
  useDocumentTitle(t(titleKey))
  return (
    <AuthShell>
      <Card className="w-full max-w-[400px] p-8">
        <div className="flex flex-col items-center">
          <img src="/infinia-logo.svg" alt="" className="h-10 w-10" />
          <h1 className="mt-4 text-center text-2xl font-semibold text-[color:var(--text)]">{t(titleKey)}</h1>
          {descriptionKey !== undefined && (
            <p className="mt-2 text-center text-sm leading-6 text-[color:var(--text-2)]">{t(descriptionKey)}</p>
          )}
        </div>
        <div className="mt-8">{children}</div>
      </Card>
      {footer}
    </AuthShell>
  )
}

interface AuthFieldProps {
  id: string
  label: string
  /** The message under the field, or undefined when the field is valid. */
  errorKey: keyof Messages | undefined
  children: ReactNode
}

/** A portal field: the base `Field` with its error line resolved from i18n. */
export function AuthField({ id, label, errorKey, children }: AuthFieldProps) {
  const { t } = useI18n()
  return (
    <Field id={id} label={label} {...(errorKey === undefined ? {} : { error: t(errorKey) })}>
      {children}
    </Field>
  )
}

/** The form-level error bar at the top of the card (R14, E8). */
export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <div data-part="form-alert">
      <Notice kind="error">{children}</Notice>
    </div>
  )
}

/** A button-look link inside the notice cards (reset, verify). */
export function AuthButtonLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className={BUTTON_DEFAULT_CLASS}>
      {label}
    </Link>
  )
}
