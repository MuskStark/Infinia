// auth page copy, English. Mirrors `auth-zh.ts` key for key.
import type { authZh } from './auth-zh.js'

export const authEn: { [K in keyof typeof authZh]: string } = {
  'auth.field.email': 'Email',
  'auth.field.displayName': 'Display name',
  'auth.field.password': 'Password',
  'auth.field.confirm': 'Confirm password',
  'auth.field.emailRequired': 'Enter your email.',
  'auth.field.emailInvalid': 'That does not look like an email address.',
  'auth.field.passwordRequired': 'Enter your password.',
  'auth.field.passwordLength': 'The password needs 8–128 characters.',
  'auth.field.displayNameLength': 'The display name needs 1–32 characters.',
  'auth.field.confirmMismatch': 'The two passwords do not match.',

  'auth.signIn.description': 'Continue with your Infinia account.',
  'auth.signIn.submit': 'Sign in',
  'auth.signIn.noAccount': 'No account yet?',
  'auth.signIn.toSignUp': 'Sign up',

  'auth.signUp.description': 'Create an Infinia account.',
  'auth.signUp.submit': 'Sign up',
  'auth.signUp.haveAccount': 'Already have an account?',
  'auth.signUp.toSignIn': 'Sign in',

  'auth.forgot.description': 'Enter the email you signed up with and we will send you a reset link.',
  'auth.forgot.submit': 'Send reset email',
  'auth.forgot.sent': 'If that email is registered, we have sent a reset email.',
  'auth.forgot.back': 'Back to sign-in',

  'auth.reset.description': 'Set a new password for your account.',
  'auth.reset.submit': 'Reset password',
  'auth.reset.incomplete': 'The link is incomplete.',
  'auth.reset.done': 'Your password has been reset.',
  'auth.reset.toSignIn': 'Go to sign-in',

  'auth.verify.done': 'Email verified, account: {{email}}',
  'auth.verify.toAccount': 'Go to account',
  'auth.verify.backHome': 'Back to home',

  'auth.authorize.title': 'Infinia for desktop wants to access your account',
  'auth.authorize.scope': 'If you continue, Infinia for desktop can read your display name and email.',
  'auth.authorize.allow': 'Authorize and continue',
  'auth.authorize.deny': 'Cancel',
  'auth.authorize.invalidTitle': 'The authorization request is incomplete or invalid',
  'auth.authorize.invalidDescription': 'Start the sign-in again from the Infinia desktop app.',
}
