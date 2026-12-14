import { useEffect, useState, type FormEvent } from 'react'

import { Button, Input } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { Link, navigate, useDocumentTitle, useRoute } from '../../lib/router.js'
import { errorKeyOf } from '../../lib/errors.js'
import { useSite } from '../../lib/site.js'
import { AuthApiError, signIn } from './auth-api.js'
import { AuthEmpty, AuthField, AuthLayout, FormAlert } from './AuthLayout.js'
import { isAuthField, parseSignIn, returnToPath, SERVER_FIELD_MESSAGE, singleFieldError, type FieldErrors } from './model.js'

/*
 * The sign-in page (specs/website R14 and the 状态机): a 400px card under the
 * fixed header. On success the visitor returns to the safe `return_to` of
 * the address bar, or the account center; a visitor who is already signed in
 * is sent to the account center at once.
 */

export function SignInPage() {
  const { t } = useI18n()
  const { query } = useRoute()
  const { account, setAccount } = useSite()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<keyof Messages | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const signedIn = account !== null
  useEffect(() => {
    if (signedIn) navigate('/account', { replace: true })
  }, [signedIn])

  // Set before the redirect branch too, so even the empty frame is titled.
  useDocumentTitle(t('page.title.signIn'))

  if (signedIn) return <AuthEmpty />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setFormError(null)
    const parsed = parseSignIn({ email, password })
    setErrors(parsed.ok ? {} : parsed.errors)
    if (!parsed.ok) return
    setSubmitting(true)
    try {
      const next = await signIn(parsed.body)
      setAccount(next)
      navigate(returnToPath(query.get('return_to')))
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
    <AuthLayout
      titleKey="page.title.signIn"
      descriptionKey="auth.signIn.description"
      footer={
        <p className="mt-4 text-sm text-[color:var(--text-2)]">
          {t('auth.signIn.noAccount')}{' '}
          <Link to="/auth/sign-up" className="font-medium text-[color:var(--accent)] hover:text-[color:var(--accent-line)]">
            {t('auth.signIn.toSignUp')}
          </Link>
        </p>
      }
    >
      {formError !== null && <FormAlert>{t(formError)}</FormAlert>}
      <form onSubmit={handleSubmit} noValidate>
        <div className="flex flex-col gap-4">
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
          <AuthField id="password" label={t('auth.field.password')} errorKey={errors.password}>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              invalid={errors.password !== undefined}
            />
          </AuthField>
        </div>
        <Button type="submit" busy={submitting} className="mt-2 w-full">
          {t('auth.signIn.submit')}
        </Button>
      </form>
    </AuthLayout>
  )
}
