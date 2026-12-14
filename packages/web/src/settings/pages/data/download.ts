/*
 * Browser download seam for the data panels (specs/web R92 修订): the same
 * blob-anchor pattern the chat page's export uses — an anchor click with an
 * object URL. Desktop flows do not come through here (they hand the server a
 * picked path instead).
 */

/** Downloads `bytes` as `fileName` through a transient object URL. */
export function downloadBytes(fileName: string, bytes: Uint8Array, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeType }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
}

/** Downloads `text` as `fileName` (the combined markdown export, R92 修订). */
export function downloadText(fileName: string, text: string): void {
  downloadBytes(fileName, new TextEncoder().encode(text), 'text/markdown;charset=utf-8')
}
