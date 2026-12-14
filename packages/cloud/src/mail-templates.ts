import type { MailMessage } from '@infinia/v2-protocol'

/**
 * The two account mails (specs/account R13): bilingual bodies — Chinese with
 * one English paragraph — and the link carried verbatim, because the spec
 * examples assert on the raw URL text (`/auth/verify?token=evt_`).
 */

function message(
  to: string,
  subject: string,
  introZh: string,
  introEn: string,
  validityZh: string,
  validityEn: string,
  url: string,
): MailMessage {
  const text = `${introZh}${validityZh}：\n${url}\n\n${introEn}${validityEn}:\n${url}`
  const html = [
    `<p>${introZh}${validityZh}：</p>`,
    `<p><a href="${url}">${url}</a></p>`,
    `<p>${introEn}${validityEn}:</p>`,
    `<p><a href="${url}">${url}</a></p>`,
  ].join('\n')
  return { to, subject, html, text }
}

/** The verification mail; `verifyUrl` is the R13 link with its one-time token. */
export function verificationMail(to: string, verifyUrl: string): MailMessage {
  return message(
    to,
    '验证你的 Infinia 邮箱',
    '欢迎来到 Infinia。请打开下面的链接验证你的邮箱',
    'Welcome to Infinia. Open the link below to verify your email address',
    '（24 小时内有效）',
    ' (valid for 24 hours)',
    verifyUrl,
  )
}

/** The password reset mail; `resetUrl` is the R13 link with its one-time token. */
export function resetMail(to: string, resetUrl: string): MailMessage {
  return message(
    to,
    '重置你的 Infinia 密码',
    '我们收到了重置你的 Infinia 密码的请求。请打开下面的链接设置新密码',
    'We received a request to reset your Infinia password. Open the link below to choose a new password',
    '（30 分钟内有效）',
    ' (valid for 30 minutes)',
    resetUrl,
  )
}
