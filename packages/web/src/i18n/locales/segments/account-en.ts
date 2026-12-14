// 〔2026-12-12 · card R10.24〕English copy for the in-app account page and the
// avatar hover card (specs/web R134–R135, E252–E253). Keys mirror
// segments/account-zh.ts; the parity test keeps the two bundles aligned.
// Registered in locales/en.ts already — only append keys here. Error-code
// lines cover the local host's route codes and the state machine's
// `lastErrorCode` values (specs/account); unknown codes fall back to
// app.account.error.generic.
const accountEn = {
  // The two cards' titles (R134 / E252)
  'app.account.card.account': 'Account',
  'app.account.card.cloud': 'Cloud service',

  // The account card's three states and their actions (R134 / E252)
  'app.account.signedOut.name': 'Signed out',
  'app.account.signIn': 'Sign in to Infinia',
  'app.account.signInHint': 'Sign in to publish plugins to the store. Local features need no account.',
  'app.account.authorizing.name': 'Waiting for authorization…',
  'app.account.cancel': 'Cancel',
  'app.account.authorizingHint': 'Your browser opened; finish signing in there.',
  'app.account.reopenAuthorize': 'Reopen the authorization page',
  'app.account.signOut': 'Sign out',
  'app.account.openAccountCenter': 'Open the account center in your browser',
  'app.account.offlineHint': 'The account service is unreachable; showing the last synced profile.',

  // Identity row's secondary info
  'app.account.emailVerified': 'Verified',
  'app.account.emailUnverified': 'Unverified',

  // Action rows shared by the hover card and the page (R135 / E253)
  'app.account.settings': 'Account settings',

  // The cloud-service card's save button (the save flow lives in
  // useSaveStoreConfig; its copy comes from app.storeConfig.*)
  'app.account.save': 'Save',

  // Loading and failures
  'app.account.loadFailed': 'Loading the account state failed.',
  'app.account.retry': 'Retry',
  'app.account.actionFailed': 'The action failed; try again.',

  // lastErrorCode / failed-action copy by error code (the server's English
  // developer message is never shown)
  'app.account.error.INVALID_GRANT': 'The sign-in credentials expired; sign in again.',
  'app.account.error.UNAUTHORIZED': 'The session is no longer authorized; sign in again.',
  'app.account.error.UNPROCESSABLE_CLOUD_UNCONFIGURED': 'No usable cloud service address is configured yet.',
  'app.account.error.UPSTREAM_STORE_FAILED': 'The store service is temporarily unavailable; try again later.',
  'app.account.error.UPSTREAM_MAIL_FAILED': 'The mail service is temporarily unavailable; try again later.',
  'app.account.error.ACCOUNT_CONFLICT': 'Already signed in; a new sign-in cannot start.',
  'app.account.error.generic': 'The operation failed; try again.',
} as const

export default accountEn
