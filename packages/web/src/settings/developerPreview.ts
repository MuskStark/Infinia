/*
 * Developer-preview recognition for the update surfaces (specs/desktop
 * 〔2026-12-14 补 · 预发布版本〕): the running version and an available
 * update version use the house prerelease form `X.Y.Z-preview.N`; when it
 * matches, the About line reads "X.Y.Z-preview.N (Developer Preview)" and
 * the update panel says the new version is a developer preview. Pure
 * predicate, no i18n here — the wording lives in the locale segments.
 */

const DEVELOPER_PREVIEW_PATTERN = /^\d+\.\d+\.\d+-preview\.\d+$/

/** True when the version is the house developer-preview form `X.Y.Z-preview.N`. */
export function isDeveloperPreview(version: string): boolean {
  return DEVELOPER_PREVIEW_PATTERN.test(version)
}
