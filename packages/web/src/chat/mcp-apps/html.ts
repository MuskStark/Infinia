/*
 * CSP meta injection (specs/mcp R26, card R6.7 §2): the host must not rewrite
 * the App's HTML body — the policy rides as a `<meta http-equiv=
 * "Content-Security-Policy">` inserted as the FIRST child of `<head>`. A
 * document without a `<head>` gets one prepended; a document that already
 * declares a policy keeps it, but ours still comes first.
 */

function metaTag(csp: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, '&quot;')}">`
}

export function injectCsp(html: string, csp: string): string {
  const tag = metaTag(csp)
  const openTag = /<head(\s[^>]*)?>/i.exec(html)
  if (openTag === null) {
    return `<head>${tag}</head>${html}`
  }
  const at = openTag.index + openTag[0].length
  return `${html.slice(0, at)}${tag}${html.slice(at)}`
}
