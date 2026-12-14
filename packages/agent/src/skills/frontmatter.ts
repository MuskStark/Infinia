/**
 * SKILL.md manifest parsing (spec S-08 清单格式, rules R2/R3). The frontmatter
 * is the project-defined two-field format: a `---` fence, then a flat YAML
 * subset of exactly `name` and `description` scalar keys, then a closing
 * `---`, then the body (every byte after the closing fence line, non-empty
 * after trim). The parser accepts only that subset — lists, nested maps,
 * block scalars and unknown keys reject the manifest, and a rejection skips
 * just its own skill (S-08 R3).
 */

/** Skill id = directory name grammar (S-08 R2). */
export const SKILL_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/
/** One `SKILL.md` read cap; a bigger file is rejected as invalid (R3). */
export const SKILL_FILE_MAX_BYTES = 1_048_576

/** Frontmatter field bounds (S-08 R3), applied after trim. */
export const SKILL_NAME_MAX = 80
export const SKILL_DESCRIPTION_MAX = 200

/** A parsed, valid SKILL.md: the two display fields plus the verbatim body. */
export interface SkillManifest {
  name: string
  description: string
  /** Every byte after the closing fence line, unmodified. */
  body: string
}

export type SkillManifestParse =
  | { ok: true; manifest: SkillManifest }
  | { ok: false; reason: string }

/** The full frontmatter block: opening fence, flat lines, closing fence. */
const FRONTMATTER_BLOCK = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/** Flat scalar key line; the value part may be empty here (checked later). */
const KEY_LINE = /^([A-Za-z][A-Za-z0-9_-]*)[ \t]*:[ \t]*(.*)$/

/**
 * Plain scalars only: YAML flow collections (`[…]`, `{…}`), block scalars
 * (`|`, `>`) and other indicator-prefixed shapes are not string scalars and
 * are rejected — this format carries exactly two string fields.
 */
function isPlainScalarShape(value: string): boolean {
  return !/^[[{|>&*!%]/.test(value)
}

/** Strips one layer of matching single/double quotes from a scalar value. */
function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1)
    }
  }
  return value
}

/**
 * Parses the restricted flat mapping between the fences. Values are plain or
 * quoted scalars; `#` comment lines and blank lines are skipped; anything
 * else (lists, nested indentation, block scalars) is a rejection.
 */
function parseFlatFields(
  text: string,
): { ok: true; fields: Map<string, string> } | { ok: false; reason: string } {
  const fields = new Map<string, string>()
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = KEY_LINE.exec(line)
    if (match === null) {
      return {
        ok: false,
        reason: `frontmatter line is not a flat "key: value" scalar: ${JSON.stringify(line)}`,
      }
    }
    const key = match[1] ?? ''
    const rawValue = (match[2] ?? '').trim()
    if (!isPlainScalarShape(rawValue)) {
      return {
        ok: false,
        reason: `frontmatter field '${key}' is not a plain string scalar: ${JSON.stringify(rawValue)}`,
      }
    }
    const value = unquote(rawValue)
    if (value === '') {
      return { ok: false, reason: `frontmatter field '${key}' has an empty value` }
    }
    if (fields.has(key)) {
      return { ok: false, reason: `frontmatter field '${key}' is duplicated` }
    }
    fields.set(key, value)
  }
  return { ok: true, fields }
}

/**
 * Parses one SKILL.md document. Every failure returns `{ok:false, reason}`
 * with an English developer message — the caller logs one warn and skips the
 * skill (S-08 R3: a broken skill never breaks the scan of the others).
 */
export function parseSkillManifest(text: string): SkillManifestParse {
  // A UTF-8 BOM must not break the opening-fence match.
  const content = text.startsWith('\uFEFF') ? text.slice(1) : text
  const block = FRONTMATTER_BLOCK.exec(content)
  if (block === null) {
    return { ok: false, reason: 'no complete "---" frontmatter block at the start of the file' }
  }
  const body = content.slice(block[0].length)
  const fields = parseFlatFields(block[1] ?? '')
  if (!fields.ok) return fields

  const name = fields.fields.get('name')
  const description = fields.fields.get('description')
  if (name === undefined) return { ok: false, reason: "frontmatter field 'name' is missing" }
  if (description === undefined) return { ok: false, reason: "frontmatter field 'description' is missing" }
  for (const key of fields.fields.keys()) {
    if (key !== 'name' && key !== 'description') {
      return { ok: false, reason: `frontmatter field '${key}' is not one of name/description` }
    }
  }
  const trimmedName = name.trim()
  const trimmedDescription = description.trim()
  if (trimmedName.length < 1 || trimmedName.length > SKILL_NAME_MAX) {
    return { ok: false, reason: `frontmatter 'name' must be 1–${String(SKILL_NAME_MAX)} characters after trim` }
  }
  if (trimmedDescription.length < 1 || trimmedDescription.length > SKILL_DESCRIPTION_MAX) {
    return {
      ok: false,
      reason: `frontmatter 'description' must be 1–${String(SKILL_DESCRIPTION_MAX)} characters after trim`,
    }
  }
  if (body.trim() === '') {
    return { ok: false, reason: 'body after the frontmatter fence is empty' }
  }
  return {
    ok: true,
    manifest: { name: trimmedName, description: trimmedDescription, body },
  }
}
