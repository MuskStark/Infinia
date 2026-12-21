/** User-facing text of the Learning Progress App — English.
 * The spec (specs/happylearning 界面) fixes the zh strings; these are their English
 * counterparts. zh.ts must carry exactly these keys (compile time via Dictionary,
 * runtime via i18n.test.ts). */
export const en = {
  'app.title': 'Learning Progress',

  'section.config': '01 / Sign-in config',
  'section.lessons': '02 / Course list',
  'section.detail': 'Course detail',

  'common.loading': 'Loading…',
  'common.previous': 'Previous',
  'common.next': 'Next',
  'common.page': 'Page {page}',
  'common.back': 'Back to list',
  'common.dash': '—',
  'common.none': 'None',

  'config.pick': 'Choose config file',
  'config.pickHint': 'Pick the JSON config exported from the original project (netschool-headers.json).',
  'config.baseUrl': 'Platform URL',
  'config.statusOk': 'Configured',
  'config.statusNone': 'Not configured',
  'config.clear': 'Clear config',
  'config.passkey': 'PASSKEY',
  'config.passkeyPlaceholder': 'Paste the whole Cookie string copied from the browser',
  'config.savePasskey': 'Save and refresh',
  'config.forgetPasskey': 'Forget key',
  'config.privacy': 'The PASSKEY never leaves this machine; it is sealed with the system keychain and never appears in logs or chats.',
  'config.savedNotice': 'Config saved.',
  'config.clearedNotice': 'Config cleared.',
  'config.passkeySaved': 'PASSKEY saved.',
  'config.passkeyCleared': 'PASSKEY forgotten.',
  'config.readFailed': 'The file could not be read.',

  'progress.major': 'Major courses',
  'progress.elective': 'Elective courses',
  'progress.hours': '{total} / {goal} hours',
  'progress.percent': '{n}% complete',
  'progress.done': 'Goal reached',
  'progress.remain': '{n} remaining',

  'lessons.kindMajor': 'Major',
  'lessons.kindElective': 'Elective',
  'lessons.empty': 'No courses on this page.',
  'lessons.hours': 'Hours',
  'lessons.course': 'Course',
  'lessons.status': 'Status',
  'lessons.passed': 'Passed',
  'lessons.failed': 'Not passed',

  'detail.learned': 'Learned {learned} s / {total} s',
  'detail.completed': 'Completed',
  'detail.empty': 'This lesson lists no coursewares.',
  'detail.loading': 'Loading the lesson…',

  'errors.sessionExpired': 'Session expired. Copy a fresh PASSKEY from the browser.',
  'errors.notConfigured': 'The learning platform is not configured yet: upload the config file and save the PASSKEY below.',
  'errors.configInvalid': 'Invalid config file: {detail}',
  'errors.passkeyMissingToken': 'The PASSKEY has no m0biletoken token — copy the whole Cookie string.',
  'errors.platformUnreachable': 'The learning platform is unreachable. Check the network and retry.',
  'errors.platformHttp': 'The learning platform request failed ({detail}).',
  'errors.platformBadJson': 'The learning platform answered something that is not JSON.',
  'errors.platformRejected': 'The learning platform rejected the request: {detail}',
  'errors.progressMissing': 'The learning platform answer has no progress data.',
  'errors.denied': 'The action was denied.',
  'errors.unknown': 'The learning action failed',
}

export type Dictionary = typeof en
