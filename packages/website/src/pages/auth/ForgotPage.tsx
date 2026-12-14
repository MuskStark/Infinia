import { useEffect, useState, type FormEvent } from 'react'

import { Button, Input } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { Link, navigate, useDocumentTitle, useRoute } from '../../lib/router.js'
import { errorKeyOf } from '../../lib/errors.js'
import { useSite } from '../../lib/site.js'
import { AuthApiError, requestReset } from './auth-api.js'
import { AuthEmpty, AuthField, AuthLayout, FormAlert } from './AuthLayout.js'
import { isAuthField, parseResetRequest, SERVER_FIELD_MESSAGE, singleFieldError, type FieldErrors } from './model.js'

/*
 * The forgot-password page (specs/website R14, E9; specs/account R3): the
 * request never reveals whether the account exists, so a 202 simply swaps
 * the form for the explanation card.
 */

export function ForgotPage() {
  const { t } = useI18n()
  const { account } = useSite()
  const [email, setEmail] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<keyof Messages | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)

  const signedIn = account !== null
  useEffect(() => {
    if (signedIn) navigate('/account', { replace: true })
  }, [signedIn])

  // Set before the redirect branch too, so even the empty frame is titled.
  useDocumentTitle(t('page.title.forgot'))

  if (signedIn) return <AuthEmpty />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setFormError(null)
    const parsed = parseResetRequest({ email })
    setErrors(parsed.ok ? {} : parsed.errors)
    if (!parsed.ok) return
    setSubmitting(true)
    try {
      await requestReset(parsed.body)
      setSent(true)
    } catch (error) {
      setSubmitting(false)
      if (error instanceof AuthApiError && error.field !== null && isAuthField(error.field)) {
        setErrors(singleFieldError(error.field, SERVER_FIELD_MESSAGE[error.field]))
      } else {
        setFormError(errorKeyOf(error))
      }
    }
  }

  if (sent) {
    return (
      <AuthLayout titleKey="page.title.forgot">
        <p data-part="auth-notice" className="text-center text-sm leading-6 text-[color:var(--text-2)]">
          {t('auth.forgot.sent')}
        </p>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      titleKey="page.title.forgot"
      descriptionKey="auth.forgot.description"
      footer={
        <p className="mt-4 text-sm">
          <Link to="/auth/sign-in" className="font-medium text-[color:var(--accent)] hover:text-[color:var(--accent-line)]">
            {t('auth.forgot.back')}
          </Link>
        </p>
      }
    >
      {formError !== null && <FormAlert>{t(formError)}</FormAlert>}
      <form onSubmit={handleSubmit} noValidate>
        <AuthField id="email" label={t('auth.field.email')} errorKey={errors.email}>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            invalid={errors.email !== undefined}
          />
        </AuthField>
        <Button type="submit" busy={submitting} className="mt-4 w-full">
          {t('auth.forgot.submit')}
        </Button>
      </form>
    </AuthLayout>
  )
}
