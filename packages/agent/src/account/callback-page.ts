/**
 * The HTML the loopback listener answers the browser with (specs/account
 * S-24 R18). These pages are local-only and self-contained — Chinese copy is
 * intentional and exempt from the i18n rule; each tries `window.close()` so
 * the browser tab opened for the authorize page goes away on its own.
 */

function pageHtml(body: string): string {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head><meta charset="utf-8"><title>Infinia</title></head>',
    '<body><p>' + body + '</p><script>window.close()</script></body>',
    '</html>',
  ].join('\n')
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
}

/** Answered after the token exchange and profile fetch succeeded. */
export function successPageHtml(): string {
  return pageHtml('登录成功，请返回 Infinia。')
}

/** Answered when the user chose "deny" on the authorize page. */
export function cancelledPageHtml(): string {
  return pageHtml('已取消登录，请返回 Infinia。')
}

/** Answered with 400 for a mismatched `state` or a failed token exchange. */
export function errorPageHtml(message: string): string {
  return pageHtml('登录失败：' + escapeHtml(message))
}
