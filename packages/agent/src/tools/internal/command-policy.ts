import type { Capability } from '../../permission/index.js'
import {
  classifyWordTable,
  hasCommandSubstitution,
  isWhitespaceChar,
  tokenize,
  ENV_ASSIGNMENT,
  WRAPPERS,
  type SubcommandVerdict,
} from './command-words.js'

export type { SubcommandVerdict } from './command-words.js'

/**
 * Compound-command permission policy for `run-command` (specs/tools/builtin.md
 * run-command 节「动态能力」〔2026-12-04 补〕 incl. 「重定向透明性」/「只读词扩充」,
 * SPEC.md R21; design direction from ZCode v2 `tool/04-bash.md`「权限模型」—
 * compound commands are split into sub-commands, the strictest sub-command
 * wins, and anything that cannot be parsed confidently fails closed. Written
 * fresh; no code copied).
 *
 * Pure functions only — no I/O, no shell execution, no process spawning. The
 * grammar is POSIX sh (what `/bin/sh -c` runs on the exec port); anything the
 * scanner does not handle explicitly must fail closed (`null` / `execute`),
 * never open.
 */

/** The per-call capability verdict the runner's dynamic hook consumes (R21). */
export interface CommandEffect {
  /** `read` only when every sub-command is readonly and the text parsed cleanly. */
  effect: 'read' | 'execute'
  /** The stripped sub-command texts; empty exactly when `unparseable` is true. */
  subcommands: string[]
  /** True when the text could not be parsed confidently (fail closed). */
  unparseable: boolean
}

/** Characters that separate shell commands outside quotes/substitutions. */
function isSeparatorChar(ch: string): boolean {
  return ch === ';' || ch === '|' || ch === '&' || ch === '\n' || ch === '\r'
}

/** One raw segment plus whether a separator (not end-of-input) ended it. */
interface Segment {
  text: string
  endedBySeparator: boolean
}

/**
 * builtin.md 拆分规则: split the command on `;`, `&&`, `||`, `|`, `&` and
 * newlines that sit outside single quotes, double quotes, backticks and
 * `$( … )`; return `null` for anything the scanner does not handle explicitly
 * (unclosed quote/paren, here-doc `<<`, process substitution `<(`/`>(`,
 * backslash-newline continuation, a separator inside a substitution, or a
 * `cd <dir>`-style rule violation — see below). The segments are then
 * stripped of leading env assignments, wrapper words and a `cd <dir>` prefix
 * that is followed by a separator (the directory is acknowledged as a cwd
 * fact only — it changes no effect class and is not part of the verdict).
 * The `&` of a redirection (`&>f`, `[n]>&fd`, `[n]<&fd`) is part of the
 * operator, not a separator, and stays inside its sub-command.
 */
export function splitSubcommands(command: string): string[] | null {
  const segments: Segment[] = []
  let current = ''
  let inSingle = false
  let inDouble = false
  let substitutionDepth = 0
  let backtickDepth = 0
  let parenDepth = 0
  const pushCurrent = (): void => {
    if (current.trim() !== '') segments.push({ text: current.trim(), endedBySeparator: true })
    current = ''
  }

  let i = 0
  while (i < command.length) {
    const ch = command[i] ?? ''
    if (inSingle) {
      if (ch === "'") inSingle = false
      current += ch
      i++
      continue
    }
    if (inDouble) {
      if (ch === '\\' && (command[i + 1] === '\n' || command[i + 1] === undefined)) return null
      if (ch === '\\') {
        current += ch + (command[i + 1] ?? '')
        i += 2
        continue
      }
      if (ch === '"') inDouble = false
      else if (ch === '`') backtickDepth = backtickDepth > 0 ? backtickDepth - 1 : backtickDepth + 1
      current += ch
      i++
      continue
    }
    if (ch === '\\' && (command[i + 1] === '\n' || command[i + 1] === undefined)) return null
    if (ch === '\\') {
      current += ch + (command[i + 1] ?? '')
      i += 2
      continue
    }
    if (ch === "'") {
      inSingle = true
      current += ch
      i++
      continue
    }
    if (ch === '"') {
      inDouble = true
      current += ch
      i++
      continue
    }
    if (ch === '`') {
      // Backticks toggle: POSIX cannot nest them without escaping, and the
      // escaped form is consumed by the backslash branch above.
      backtickDepth = backtickDepth > 0 ? backtickDepth - 1 : backtickDepth + 1
      current += ch
      i++
      continue
    }
    if (ch === '$' && command[i + 1] === '(') {
      substitutionDepth++
      current += '$('
      i += 2
      continue
    }
    if (ch === '<') {
      if (command[i + 1] === '<') return null // here-doc body is unread text
      if (command[i + 1] === '(') return null // process substitution
      current += ch
      i++
      continue
    }
    if (ch === '>' && command[i + 1] === '(') return null // process substitution
    if (ch === '(') {
      parenDepth++
      current += ch
      i++
      continue
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth--
      else if (substitutionDepth > 0) substitutionDepth--
      else return null // stray closing paren
      current += ch
      i++
      continue
    }
    if (ch === '&' && command[i + 1] === '>') {
      current += ch // `&>` / `&>>` redirect operator, not a separator
      i++
      continue
    }
    if (ch === '&' && (command[i - 1] === '>' || command[i - 1] === '<')) {
      current += ch // `[n]>&fd` / `[n]<&fd` duplication, not a separator
      i++
      continue
    }
    if (isSeparatorChar(ch)) {
      // A separator inside a substitution is exactly the fail-closed case the
      // spec names; inside a plain paren group it genuinely starts a new
      // sub-command (the group's own words miss the table and fail closed).
      if (backtickDepth > 0 || substitutionDepth > 0) return null
      pushCurrent()
      i++
      continue
    }
    current += ch
    i++
  }
  if (inSingle || inDouble || substitutionDepth > 0 || backtickDepth > 0 || parenDepth > 0) return null
  if (current.trim() !== '') segments.push({ text: current.trim(), endedBySeparator: false })

  const out: string[] = []
  for (const segment of segments) {
    const stripped = stripPrefixes(segment)
    if (stripped === null) return null // eval behind the prefixes
    if (stripped === '') continue // nothing but assignments/wrappers
    out.push(stripped)
  }
  return out
}

/**
 * Strips one segment's leading env assignments, wrapper words and a
 * `cd <dir>` head that a separator follows (cwd fact). Returns the remaining
 * sub-command text (`''` when nothing command-like remains), or `null` when
 * the segment's command word is `eval` — the spec's fail-closed case. A bare
 * trailing `env` (no arguments) survives as its own sub-command: it prints
 * the environment, and the word table classes it readonly.
 */
function stripPrefixes(segment: Segment): string | null {
  // The shell evaluates a substitution in an assignment value (or anywhere before
  // the command word) before the command runs, so a stripped prefix must not
  // hide one: fail closed on the whole segment (R21).
  const tokens = tokenize(segment.text)
  let k = 0
  let lastStripped: string | undefined
  for (;;) {
    const token = tokens[k]
    if (token === undefined) return lastStripped === 'env' ? 'env' : '' // only assignments/wrappers
    if (ENV_ASSIGNMENT.test(token.value) || WRAPPERS.has(token.value)) {
      lastStripped = token.value
      k++
      continue
    }
    break
  }
  if (k > 0 && hasCommandSubstitution(tokens.slice(0, k).map((token) => token.value).join(' '))) return null
  // 〔2026-12-29 补 · 安全审查〕 A plain assignment value arms the command
  // behind it all the same (`PATH=… cat`, `GIT_EXTERNAL_DIFF=… git diff`):
  // the scanner does not judge values, so an assignment prefix before a
  // command word fails closed. A wrapper alone (`env ls`) still strips.
  if (tokens.slice(0, k).some((token) => ENV_ASSIGNMENT.test(token.value))) return null
  const head = tokens[k]
  if (head === undefined) return ''
  if (head.value === 'eval') return null
  // `cd <dir>` followed by a separator: drop the whole segment. A standalone
  // `cd` or a `cd` with extra operands stays and misses the readonly table.
  if (
    segment.endedBySeparator &&
    head.value === 'cd' &&
    tokens.length - k === 2 &&
    tokens[k + 1] !== undefined
  ) {
    return ''
  }
  return segment.text.slice(head.start).trim()
}

/** One parsed redirection operator: where it ends and whether it is transparent. */
interface ParsedRedirect {
  end: number
  transparent: boolean
}

/**
 * builtin.md 重定向透明性〔2026-12-04 补〕: parses the redirection operator at
 * `i` (`fd` is the leading digit when the caller saw one at word start).
 * Transparent — strips to nothing for the verdict: `>/dev/null`, `2>/dev/null`,
 * `&>/dev/null`, the stream passes `2>&1` and `1>&2`, and `< file` (stdin read
 * from a file). Everything else (`> f`, `>> f`, `2> f`, `<>`, `&>>`, `2>&3`,
 * `>&2`, `1>/dev/null`, …) is not on the list and keeps the sub-command in
 * the write class, so any malformed or unknown form also lands on
 * `transparent: false` — the fail-closed direction.
 */
function parseRedirect(text: string, i: number, fd: string | null): ParsedRedirect {
  let j = i
  if (fd !== null) j++ // the leading digit was part of the operator
  let kind: 'in' | 'out' | 'amp'
  if (text[j] === '&' && text[j + 1] === '>') {
    kind = 'amp'
    j += 2
  } else if (text[j] === '<') {
    kind = 'in'
    j++
  } else if (text[j] === '>') {
    kind = 'out'
    j++
  } else {
    return { end: j, transparent: false }
  }
  let append = false
  if (text[j] === '>') {
    if (kind === 'in') return { end: j + 1, transparent: false } // `<>` read-write
    append = true
    j++ // `>>` / `&>>` append forms
    if (kind === 'out') return { end: j, transparent: false } // `>>` is not on the list
  }
  if (text[j] === '&' && kind !== 'amp') {
    // Duplication `[n]>&word` / `[n]<&word`.
    j++
    let dup = ''
    while (j < text.length && /[0-9-]/.test(text[j] ?? '')) {
      dup += text[j]
      j++
    }
    const tail = text[j] ?? ''
    if (dup === '' || (tail !== '' && !isWhitespaceChar(tail) && tail !== '<' && tail !== '>')) {
      return { end: j, transparent: false }
    }
    return { end: j, transparent: (fd === '2' && dup === '1') || (fd === '1' && dup === '2') }
  }
  while (j < text.length && isWhitespaceChar(text[j] ?? '')) j++
  let target: string | null = null
  const quote = text[j]
  if (quote === "'" || quote === '"') {
    const close = text.indexOf(quote, j + 1)
    if (close === -1) return { end: j, transparent: false } // unreachable: splitter checks balance
    target = text.slice(j + 1, close)
    j = close + 1
  } else {
    const start = j
    while (j < text.length) {
      const c = text[j] ?? ''
      if (isWhitespaceChar(c) || c === '<' || c === '>') break
      j++
    }
    if (j > start) target = text.slice(start, j)
  }
  if (target === null) return { end: j, transparent: false } // operator without a target
  const transparent =
    kind === 'amp'
      ? !append && target === '/dev/null' // `&>/dev/null` only
      : kind === 'out'
        ? !append && target === '/dev/null' && (fd === null || fd === '2') // `>` / `2>`
        : fd === null // `< file` with any target: reads, writes nowhere
  return { end: j, transparent }
}

/** Result of scanning one sub-command for redirections. */
interface RedirectScan {
  /** Text with the transparent redirects removed, trimmed. */
  stripped: string
  /** True when a non-transparent unquoted redirection was present. */
  writes: boolean
}

/**
 * Strips the transparent redirections of a sub-command and reports whether
 * any other unquoted redirection remains (→ write class). Quote-aware and
 * substitution-aware: quoted operator characters are literal text, and
 * redirections inside `$( … )`/backticks are left in place — those texts are
 * rejected by the word classifier's substitution check anyway.
 */
function stripTransparentRedirects(text: string): RedirectScan {
  let out = ''
  let writes = false
  let inSingle = false
  let inDouble = false
  let substDepth = 0
  let backtickDepth = 0
  let i = 0
  while (i < text.length) {
    const ch = text[i] ?? ''
    if (inSingle) {
      if (ch === "'") inSingle = false
      out += ch
      i++
      continue
    }
    if (inDouble) {
      if (ch === '\\' && i + 1 < text.length) {
        out += ch + (text[i + 1] ?? '')
        i += 2
        continue
      }
      if (ch === '"') inDouble = false
      out += ch
      i++
      continue
    }
    if (ch === '\\' && i + 1 < text.length) {
      out += ch + (text[i + 1] ?? '')
      i += 2
      continue
    }
    if (ch === "'") {
      inSingle = true
      out += ch
      i++
      continue
    }
    if (ch === '"') {
      inDouble = true
      out += ch
      i++
      continue
    }
    if (ch === '`') {
      backtickDepth = backtickDepth > 0 ? backtickDepth - 1 : backtickDepth + 1
      out += ch
      i++
      continue
    }
    if (ch === '$' && text[i + 1] === '(') {
      substDepth++
      out += '$('
      i += 2
      continue
    }
    if (ch === ')' && substDepth > 0) {
      substDepth--
      out += ch
      i++
      continue
    }
    if (substDepth > 0 || backtickDepth > 0) {
      out += ch
      i++
      continue
    }
    const digitForm =
      /[0-9]/.test(ch) && (text[i + 1] === '<' || text[i + 1] === '>') && (i === 0 || isWhitespaceChar(text[i - 1] ?? ''))
    if (ch === '<' || ch === '>' || digitForm || (ch === '&' && text[i + 1] === '>')) {
      const parsed = parseRedirect(text, i, digitForm ? ch : null)
      if (!parsed.transparent) {
        writes = true
        break
      }
      out += ' '
      i = parsed.end
      continue
    }
    out += ch
    i++
  }
  return { stripped: out.trim(), writes }
}

/**
 * builtin.md 判定表 (〔2026-12-04 补〕): transparent redirections are stripped
 * before the word-table lookup; any other redirection forces the write class;
 * everything else (word tables, git forms, awk/sed/env conditions, command
 * substitution → unknown) is decided by `classifyWordTable`.
 */
export function subcommandVerdict(word: string): SubcommandVerdict {
  const scan = stripTransparentRedirects(word)
  if (scan.writes) return 'write'
  return classifyWordTable(scan.stripped)
}

/**
 * R21 verdict for a whole command string (builtin.md 结论): `read` only when
 * the text parsed cleanly and every sub-command is readonly; anything not
 * parseable confidently — or with any non-readonly sub-command — is
 * `execute` and goes through approval exactly as the static declaration did.
 * A command that strips to zero sub-commands is also `execute` (nothing
 * vouchable was extracted from it).
 */
export function commandEffect(command: string): CommandEffect {
  const subcommands = splitSubcommands(command)
  if (subcommands === null || subcommands.length === 0) {
    return { effect: 'execute', subcommands: [], unparseable: subcommands === null }
  }
  const readonly = subcommands.every((sub) => subcommandVerdict(sub) === 'readonly')
  return { effect: readonly ? 'read' : 'execute', subcommands, unparseable: false }
}

/**
 * The R21 hook payload for `run-command`: the capability the runner uses for
 * the decision and the frames — the verdict's effect at `workspace` scope.
 */
export function capabilityOfCommand(command: string): Capability {
  return { effect: commandEffect(command).effect, scope: 'workspace' }
}
