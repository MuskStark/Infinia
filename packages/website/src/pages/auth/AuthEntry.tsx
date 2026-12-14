import { useRoute } from '../../lib/router.js'

import { NotFoundPage } from '../NotFoundPage.js'
import { AuthorizePage } from './AuthorizePage.js'
import { ForgotPage } from './ForgotPage.js'
import { ResetPage } from './ResetPage.js'
import { SignInPage } from './SignInPage.js'
import { SignUpPage } from './SignUpPage.js'
import { VerifyPage } from './VerifyPage.js'

/*
 * The account portal's entry (specs/website's route table): one lazy chunk
 * for the five portal pages and the authorization page, dispatched by path.
 */

export default function AuthEntry() {
  const { path } = useRoute()
  switch (path) {
    case '/auth/sign-in':
      return <SignInPage />
    case '/auth/sign-up':
      return <SignUpPage />
    case '/auth/forgot':
      return <ForgotPage />
    case '/auth/reset':
      return <ResetPage />
    case '/auth/verify':
      return <VerifyPage />
    case '/authorize':
      return <AuthorizePage />
    default:
      return <NotFoundPage />
  }
}
