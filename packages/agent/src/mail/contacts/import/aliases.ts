/**
 * Header alias mapping for contact import (specs/mail R12): the four logical
 * columns — email, nickname, notes, tags — are recognized through their
 * alias lists case-insensitively (whitespace collapsed), the first matching
 * header cell wins for its role, and unknown columns are silently dropped.
 * A file whose header maps no email column aborts with
 * `EMAIL_COLUMN_MISSING`.
 */

import { ImportFileError } from './types.js'

/** The four logical columns a contact row maps onto (R12). */
export type ImportColumnRole = 'email' | 'nickname' | 'notes' | 'tags'

/** The alias lists, all entries lowercased (R12 — the spec's lists verbatim). */
const COLUMN_ALIASES: Readonly<Record<ImportColumnRole, readonly string[]>> = {
  email: ['email', 'e-mail', 'mail', 'address', '邮箱', '电子邮件', '電子郵件'],
  nickname: ['name', 'nickname', 'display name', 'fullname', 'full name', '姓名', '昵称', '暱稱', '名字'],
  notes: ['notes', 'note', 'comment', 'comments', 'remark', '备注', '注释', '備註'],
  tags: ['tags', 'tag', 'labels', 'label', 'group', 'groups', '标签', '分组', '標籤', '分組'],
}

const ROLES: readonly ImportColumnRole[] = ['email', 'nickname', 'notes', 'tags']

/** The English abort message for a header without an email column (digest §8). */
export const EMAIL_COLUMN_MISSING_MESSAGE =
  "Missing an email column (expected a header like 'email', 'E-mail', or '邮箱')"

/** Normalizes one header cell for alias comparison: trimmed, lowercased, inner whitespace collapsed. */
function normalizeHeaderCell(cell: string): string {
  return cell.trim().toLowerCase().replace(/\s+/g, ' ')
}

function roleOfHeaderCell(cell: string): ImportColumnRole | null {
  const normalized = normalizeHeaderCell(cell)
  for (const role of ROLES) {
    if ((COLUMN_ALIASES[role] as readonly string[]).includes(normalized)) return role
  }
  return null
}

/**
 * Maps the header cells onto logical columns (R12): first matching cell wins
 * per role, unknown cells are dropped. Answers `null` when no cell maps to
 * any role — the workbook-header detector uses that to keep scanning.
 */
export function mapHeaderColumns(headerCells: string[]): Map<ImportColumnRole, number> | null {
  const mapped = new Map<ImportColumnRole, number>()
  headerCells.forEach((cell, index) => {
    const role = roleOfHeaderCell(cell)
    if (role !== null && !mapped.has(role)) mapped.set(role, index)
  })
  return mapped.size === 0 ? null : mapped
}

/**
 * Requires the header to carry an email column (R12); otherwise raises the
 * single file-level `EMAIL_COLUMN_MISSING` abort.
 */
export function requireEmailColumn(mapped: Map<ImportColumnRole, number> | null): Map<ImportColumnRole, number> {
  if (mapped === null || !mapped.has('email')) {
    throw new ImportFileError('EMAIL_COLUMN_MISSING', EMAIL_COLUMN_MISSING_MESSAGE)
  }
  return mapped
}
