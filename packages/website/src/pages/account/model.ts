import {
  IconEmojiSchema,
  type Category,
  type CreatePackageBody,
  type PackageVersion,
  type PublisherPackage,
  type UpdatePackageBody,
} from '@infinia/v2-protocol'

import type { Messages } from '../../i18n/index.js'

/*
 * Pure helpers of the account center (specs/website R20–R21): the SemVer
 * comparison behind the "latest version" column, the client-side validation
 * of the shared create / edit form (the request is never sent when a field
 * is off), and the body / URL builders that keep unchanged and unfilled
 * optional fields off the wire. Everything testable about the forms lives
 * here.
 */

/** Negative when `a` is lower, positive when `a` is higher (three Segments, specs/store R8). */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map((part) => Number(part))
  const right = b.split('.').map((part) => Number(part))
  for (let index = 0; index < 3; index += 1) {
    const x = left[index] ?? 0
    const y = right[index] ?? 0
    if (x !== y) return x - y
  }
  return 0
}

/** The highest version of a package by SemVer, or null when there is none. */
export function latestVersionOf(pkg: PublisherPackage): PackageVersion | null {
  let best: PackageVersion | null = null
  for (const version of pkg.versions) {
    if (best === null || compareVersions(version.version, best.version) > 0) best = version
  }
  return best
}

/** The upload URL of a new version; the query string appears only with a changelog. */
export function versionUploadUrl(packageId: string, changelog: string): string {
  const base = `/api/v1/store/publisher/packages/${packageId}/versions`
  return changelog === '' ? base : `${base}?changelog=${encodeURIComponent(changelog)}`
}

export const PACKAGE_ID_PATTERN = /^app\.infinia\.[a-z0-9][a-z0-9-]{0,62}$/
const HTTPS_URL_PATTERN = /^https:\/\/\S+$/
const TAG_PATTERN = /^[a-z0-9-]{1,24}$/
const URL_MAX_LENGTH = 2048
export const TAGS_MAX_COUNT = 8

export interface PackageFormInput {
  id: string
  name: string
  summary: string
  description: string
  category: Category
  iconEmoji: string
  /** The raw input text; parsed by {@link parseTags} into the wire format. */
  tags: string
  homepage: string
  repository: string
}

export type PackageFormField =
  | 'id'
  | 'name'
  | 'summary'
  | 'description'
  | 'iconEmoji'
  | 'tags'
  | 'homepage'
  | 'repository'

const PACKAGE_FORM_FIELDS: PackageFormField[] = ['id', 'name', 'summary', 'description', 'iconEmoji', 'tags', 'homepage', 'repository']

/** True when `field` is a name this form can put an error under. */
export function isPackageFormField(field: string): field is PackageFormField {
  return (PACKAGE_FORM_FIELDS as string[]).includes(field)
}

/** What each invalid field says under itself (specs/store field limits). */
export const PACKAGE_FIELD_ERROR_KEYS: Record<PackageFormField, keyof Messages> = {
  id: 'account.developer.form.idInvalid',
  name: 'account.developer.form.nameInvalid',
  summary: 'account.developer.form.summaryInvalid',
  description: 'account.developer.form.descriptionInvalid',
  iconEmoji: 'account.developer.form.iconInvalid',
  tags: 'account.developer.form.tagsInvalid',
  homepage: 'account.developer.form.urlInvalid',
  repository: 'account.developer.form.urlInvalid',
}

/** The form's input for a package's current values (edit mode prefill). */
export function formInputOf(pkg: PublisherPackage): PackageFormInput {
  return {
    id: pkg.id,
    name: pkg.name,
    summary: pkg.summary,
    description: pkg.description,
    category: pkg.category,
    iconEmoji: pkg.iconEmoji ?? '',
    tags: pkg.tags.join(', '),
    homepage: pkg.homepage ?? '',
    repository: pkg.repository ?? '',
  }
}

/**
 * The tags text as the wire array: split on the ASCII and the fullwidth
 * comma, trimmed, empties dropped, duplicates keeping their first spot.
 */
export function parseTags(text: string): string[] {
  const seen = new Set<string>()
  for (const raw of text.split(/,|，/)) {
    const tag = raw.trim()
    if (tag === '' || seen.has(tag)) continue
    seen.add(tag)
  }
  return [...seen]
}

/**
 * The fields that fail their client-side checks; the form sends nothing
 * while this is non-empty. Edit mode skips the id — it is read-only there
 * and never part of the request.
 */
export function packageFormErrors(form: PackageFormInput, editMode = false): PackageFormField[] {
  const invalid: PackageFormField[] = []
  if (!editMode && !PACKAGE_ID_PATTERN.test(form.id.trim())) invalid.push('id')
  const name = form.name.trim()
  if (name.length < 1 || name.length > 80) invalid.push('name')
  const summary = form.summary.trim()
  if (summary.length < 1 || summary.length > 200) invalid.push('summary')
  if (form.description.length > 20000) invalid.push('description')
  const icon = form.iconEmoji.trim()
  if (icon !== '' && !IconEmojiSchema.safeParse(icon).success) invalid.push('iconEmoji')
  const tags = parseTags(form.tags)
  if (tags.length > TAGS_MAX_COUNT || tags.some((tag) => !TAG_PATTERN.test(tag))) invalid.push('tags')
  const homepage = form.homepage.trim()
  if (homepage !== '' && (homepage.length > URL_MAX_LENGTH || !HTTPS_URL_PATTERN.test(homepage))) invalid.push('homepage')
  const repository = form.repository.trim()
  if (repository !== '' && (repository.length > URL_MAX_LENGTH || !HTTPS_URL_PATTERN.test(repository))) invalid.push('repository')
  return invalid
}

/**
 * The create body: the four required fields always travel, the optionals
 * only when filled — an empty homepage, repository or tag list stays off
 * the request entirely, as the spec's create example requires.
 */
export function buildCreateBody(form: PackageFormInput): CreatePackageBody {
  const body: CreatePackageBody = {
    id: form.id.trim(),
    name: form.name.trim(),
    summary: form.summary.trim(),
    description: form.description,
    category: form.category,
  }
  const icon = form.iconEmoji.trim()
  if (icon !== '') body.iconEmoji = icon
  const tags = parseTags(form.tags)
  if (tags.length > 0) body.tags = tags
  const homepage = form.homepage.trim()
  if (homepage !== '') body.homepage = homepage
  const repository = form.repository.trim()
  if (repository !== '') body.repository = repository
  return body
}

function sameTags(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((tag, index) => tag === b[index])
}

/**
 * The update body: exactly the fields the form changed, null when nothing
 * changed (the save button stays disabled). The cloud updates a field when
 * it appears, so a cleared icon, homepage or repository travels as `''`
 * (stored as null, specs/store R19) and a cleared tag list as `[]`.
 */
export function buildUpdateBody(form: PackageFormInput, initial: PublisherPackage): UpdatePackageBody | null {
  const body: UpdatePackageBody = {}
  const name = form.name.trim()
  if (name !== initial.name) body.name = name
  const summary = form.summary.trim()
  if (summary !== initial.summary) body.summary = summary
  if (form.description !== initial.description) body.description = form.description
  if (form.category !== initial.category) body.category = form.category
  const icon = form.iconEmoji.trim()
  if (icon !== (initial.iconEmoji ?? '')) body.iconEmoji = icon
  const tags = parseTags(form.tags)
  if (!sameTags(tags, initial.tags)) body.tags = tags
  const homepage = form.homepage.trim()
  if (homepage !== (initial.homepage ?? '')) body.homepage = homepage
  const repository = form.repository.trim()
  if (repository !== (initial.repository ?? '')) body.repository = repository
  return Object.keys(body).length === 0 ? null : body
}
