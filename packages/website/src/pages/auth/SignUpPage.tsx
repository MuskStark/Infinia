import { useEffect, useState, type FormEvent } from 'react'

import { Button, Input } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { Link, navigate, useDocumentTitle, useRoute } from '../../lib/router.js'
import { errorKeyOf } from '../../lib/errors.js'
import { useSite } from '../../lib/site.js'
import { AuthApiError, signUp } from './auth-api.js'
import { AuthEmpty, AuthField, AuthLayout, FormAlert } from './AuthLayout.js'
import { isAuthField, parseSignUp, returnToPath, SERVER_FIELD_MESSAGE, singleFieldError, type FieldErrors } from './model.js'

/*
 * The sign-up page (specs/website R14, specs/account): like the sign-in
 * card, plus the optional display name and the password confirmation. On
 * success the visitor lands in the account center, or at the `return_to`.
 */

export function SignUpPage() {
  const { t } = useI18n()
  const { query } = useRoute()
  const { account, setAccount } = useSite()
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<keyof Messages | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const signedIn = account !== null
  useEffect(() => {
    if (signedIn) navigate('/account', { replace: true })
  }, [signedIn])

  // Set before the redirect branch too, so even the empty frame is titled.
  useDocumentTitle(t('page.title.signUp'))

  if (signedIn) return <AuthEmpty />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setFormError(null)
    const parsed = parseSignUp({ email, displayName, password, confirm })
    setErrors(parsed.ok ? {} : parsed.errors)
    if (!parsed.ok) return
    setSubmitting(true)
    try {
      const next = await signUp(parsed.body)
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
      titleKey="page.title.signUp"
      descriptionKey="auth.signUp.description"
      footer={
        <p className="mt-4 text-sm text-[color:var(--text-2)]">
          {t('auth.signUp.haveAccount')}{' '}
          <Link to="/auth/sign-in" className="font-medium text-[color:var(--accent)] hover:text-[color:var(--accent-line)]">
            {t('auth.signUp.toSignIn')}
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
          <AuthField id="displayName" label={t('auth.field.displayName')} errorKey={errors.displayName}>
            <Input
              id="displayName"
              name="displayName"
              type="text"
              autoComplete="name"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              invalid={errors.displayName !== undefined}
            />
          </AuthField>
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
          {t('auth.signUp.submit')}
        </Button>
      </form>
    </AuthLayout>
  )
}
