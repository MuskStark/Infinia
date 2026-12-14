import { useState, type FormEvent } from 'react'

import { Button, Input } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { useRoute } from '../../lib/router.js'
import { errorKeyOf } from '../../lib/errors.js'
import { AuthApiError, resetPassword } from './auth-api.js'
import { AuthButtonLink, AuthField, AuthLayout, FormAlert } from './AuthLayout.js'
import { isAuthField, parseNewPassword, SERVER_FIELD_MESSAGE, singleFieldError, type FieldErrors } from './model.js'

/*
 * The reset-password page (specs/website R14; specs/account R13): the token
 * comes from the email's link, an incomplete link shows the explanation
 * card, and a confirmed reset ends in the card pointing back to sign-in.
 * Unlike the other portal pages it never redirects a signed-in visitor.
 */

export function ResetPage() {
  const { t } = useI18n()
  const { query } = useRoute()
  const token = query.get('token')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<keyof Messages | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)

  if (token === null || token === '') {
    return (
      <AuthLayout titleKey="page.title.reset">
        <p data-part="auth-notice" className="text-center text-sm leading-6 text-[color:var(--text-2)]">
          {t('auth.reset.incomplete')}
        </p>
      </AuthLayout>
    )
  }

  if (done) {
    return (
      <AuthLayout titleKey="page.title.reset">
        <div data-part="auth-notice" className="flex flex-col items-center gap-4 text-center">
          <p className="text-sm leading-6 text-[color:var(--text-2)]">{t('auth.reset.done')}</p>
          <AuthButtonLink to="/auth/sign-in" label={t('auth.reset.toSignIn')} />
        </div>
      </AuthLayout>
    )
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setFormError(null)
    const parsed = parseNewPassword({ password, confirm })
    setErrors(parsed.ok ? {} : parsed.errors)
    if (!parsed.ok) return
    setSubmitting(true)
    try {
      await resetPassword({ token: token ?? '', password: parsed.password })
      setDone(true)
    } catch (error) {
      setSubmitting(false)
      if (error instanceof AuthApiError && error.field !== null && isAuthField(error.field)) {
        setErrors(singleFieldError(error.field, SERVER_FIELD_MESSAGE[error.field]))
      } else {
        setFormError(errorKeyOf(error))
      }
    }
  }

  return (
    <AuthLayout titleKey="page.title.reset" descriptionKey="auth.reset.description">
      {formError !== null && <FormAlert>{t(formError)}</FormAlert>}
      <form onSubmit={handleSubmit} noValidate>
        <div className="flex flex-col gap-4">
          <AuthField id="password" label={t('auth.field.password')} errorKey={errors.password}>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              invalid={errors.password !== undefined}
            />
          </AuthField>
          <AuthField id="confirm" label={t('auth.field.confirm')} errorKey={errors.confirm}>
            <Input
              id="confirm"
              name="confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              invalid={errors.confirm !== undefined}
            />
          </AuthField>
        </div>
        <Button type="submit" busy={submitting} className="mt-2 w-full">
          {t('auth.reset.submit')}
        </Button>
      </form>
    </AuthLayout>
  )
}
