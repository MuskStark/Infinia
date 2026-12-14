import { Audiences, type Audience } from './model.js'

/**
 * Front-matter parsing (docs site rule: every page carries at least `title`
 * and `audience`; a missing or invalid value fails the build with the file
 * path). The format is a deliberately small subset: the file starts with a
 * line containing exactly `---`, then `key: value` lines (split on the first
 * colon), closed by another `---`. Unknown keys are rejected so typos never
 * pass silently.
 */

export interface FrontMatter {
  title: string
  audience: Audience
  order: number | undefined
  body: string
}

export class FrontMatterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FrontMatterError'
  }
}

/** Splits `key: value` on the first colon; the value keeps its colons. */
function parseField(line: string, file: string, index: number): { key: string; value: string } {
  const colon = line.indexOf(':')
  if (colon <= 0) {
    throw new FrontMatterError(`${file}:${index}: front-matter line must be 'key: value', got: ${line.trim()}`)
  }
  return { key: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() }
}

/**
 * Parses and validates the front-matter block. Throws
 * {@link FrontMatterError} with a `file:line` prefix on any problem.
 */
export function parseFrontMatter(source: string, file: string): FrontMatter {
  const lines = source.split('\n')
  if ((lines[0] ?? '').trim() !== '---') {
    throw new FrontMatterError(`${file}:1: page must start with a '---' front-matter block`)
  }
  let end = -1
  for (let index = 1; index < lines.length; index++) {
    if ((lines[index] ?? '').trim() === '---') {
      end = index
      break
    }
  }
  if (end === -1) {
    throw new FrontMatterError(`${file}:1: front-matter block is never closed with '---'`)
  }
  let title: string | undefined
  let audience: Audience | undefined
  let order: number | undefined
  for (let index = 1; index < end; index++) {
    const line = lines[index] ?? ''
    if (line.trim() === '') continue
    const { key, value } = parseField(line, file, index + 1)
    if (key === 'title') {
      title = value
    } else if (key === 'audience') {
      if (!(Audiences as readonly string[]).includes(value)) {
        throw new FrontMatterError(
          `${file}:${index + 1}: 'audience' must be one of ${Audiences.join(', ')}, got: ${value}`,
        )
      }
      audience = value as Audience
    } else if (key === 'order') {
      const parsed = Number(value)
      if (!Number.isInteger(parsed)) {
        throw new FrontMatterError(`${file}:${index + 1}: 'order' must be an integer, got: ${value}`)
      }
      order = parsed
    } else {
      throw new FrontMatterError(`${file}:${index + 1}: unknown front-matter key '${key}'`)
    }
  }
  if (title === undefined || title.trim() === '') {
    throw new FrontMatterError(`${file}: front-matter is missing a non-empty 'title'`)
  }
  if (audience === undefined) {
    throw new FrontMatterError(`${file}: front-matter is missing 'audience'`)
  }
  return { title, audience, order, body: lines.slice(end + 1).join('\n') }
}
