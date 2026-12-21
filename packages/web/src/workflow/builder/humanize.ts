/*
 * Humanised names (card E2): `read-file` → "Read File". Words split on
 * dashes, underscores and spaces; each word's first letter capitalized.
 */
export function titleCase(name: string): string {
  return name
    .split(/[-_ ]+/)
    .filter((word) => word !== '')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}
