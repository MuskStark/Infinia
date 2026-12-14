// Commit message parsing shared by scripts/check-commits.mjs and
// scripts/changelog.mjs (release card, 2026-12-13). The rule the repo works
// under: every commit message is Conventional Commits in English
// (`type(scope)!: subject`, types below), no CJK characters anywhere.
//
// History tolerance: the earlier rebuild batches decorated the type with an
// emoji (`✨ feat(...)`). A leading run of non-letter, non-digit decoration
// before the type is accepted so those commits parse; the type itself is
// still validated. Pure functions only — no I/O — so both the gate and the
// changelog can unit-test the parsing directly.

/** The Conventional Commit types this repository allows. */
export const COMMIT_TYPES = ['feat', 'fix', 'docs', 'refactor', 'test', 'chore', 'ci', 'build', 'perf', 'release']

/**
 * Header pattern. An optional decoration prefix (emoji, arrows) may precede
 * the type; then `type(scope)?!?: subject` with a non-empty subject. The
 * scope may contain anything except parentheses.
 */
const HEADER_PATTERN = /^(?:[^\p{L}\p{N}]+[\s.]+)?(feat|fix|docs|refactor|test|chore|ci|build|perf|release)(?:\(([^)]*)\))?(!)?: (.+)$/u

/** CJK characters: Han (incl. extensions), kana, hangul, CJK punctuation, fullwidth forms. */
const CJK_PATTERN = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff01-\uff60]/

/** True when the text carries any CJK character (subjects, bodies, scopes). */
export function containsCjk(text) {
  return CJK_PATTERN.test(text)
}

/**
 * Parses one Conventional Commit header. Returns
 * `{ type, scope, breaking, subject }` or `null` when the header does not
 * conform. `scope` is `''` when absent, `breaking` is true for `!`.
 */
export function parseConventionalHeader(header) {
  const match = HEADER_PATTERN.exec(header)
  if (match === null) return null
  const [, type, scope, breaking, subject] = match
  return {
    type: type ?? '',
    scope: scope ?? '',
    breaking: breaking !== undefined,
    subject: subject ?? '',
  }
}

/**
 * Validates one commit. `commit` is `{ subject, body, isMerge }` (the raw
 * header line and the message tail). Merge commits are skipped: `null`.
 * Returns a one-line human reason when the message breaks a rule, `null`
 * when it passes.
 */
export function validateCommitMessage(commit) {
  if (commit.isMerge) return null
  const parsed = parseConventionalHeader(commit.subject)
  if (parsed === null) {
    return `header is not a Conventional Commit (expected "type(scope): subject" with type one of: ${COMMIT_TYPES.join('|')})`
  }
  if (containsCjk(parsed.subject)) return 'subject contains CJK characters; commit messages are English only'
  if (containsCjk(commit.body)) return 'body contains CJK characters; commit messages are English only'
  return null
}
