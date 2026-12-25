/*
 * A failed window shot must not stay broken (specs/website R45, E33): the
 * public path to the site drops single requests now and then, and an `<img>`
 * that failed once never asks again. `retryShot` is the `onError` of every
 * shot on the home page; it asks for the same address again up to four times,
 * waiting a little longer each time, then leaves the image alone.
 */

const DELAYS_MS = [500, 1000, 2000, 4000] as const

export function retryShot(event: React.SyntheticEvent<HTMLImageElement>): void {
  const img = event.currentTarget
  const attempt = Number(img.dataset.retry ?? 0)
  if (attempt >= DELAYS_MS.length) {
    return
  }
  img.dataset.retry = String(attempt + 1)
  const address = img.currentSrc || img.src
  window.setTimeout(() => {
    img.srcset = img.srcset
    img.src = address
  }, DELAYS_MS[attempt])
}
