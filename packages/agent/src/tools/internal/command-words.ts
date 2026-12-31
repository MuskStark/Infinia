/**
 * Word tables and per-word classification for `command-policy.ts`
 * (specs/tools/builtin.md run-command 节「判定表」〔2026-12-04 补〕, SPEC.md R21).
 * Split out of command-policy.ts for the 500-line rule; written fresh, no
 * code copied. Pure functions only — no I/O, no shell execution.
 */

/** Verdict for one sub-command's command word table lookup. */
export type SubcommandVerdict = 'readonly' | 'write' | 'unknown'

/** One whitespace-delimited word: `value` is the unquoted text it runs as. */
export interface Token {
  value: string
  /** Index of the token's first character in the scanned text. */
  start: number
  /** Index just past the token's last character. */
  end: number
}

export function isWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\t'
}

/**
 * Splits text into whitespace-separated words, honoring single/double quotes
 * and backslash escapes (a quoted or escaped space stays inside the word).
 * Token `value`s are what the shell would use as the word's text: outer
 * quotes are stripped and escapes resolved, so `"echo"` and `su\do` compare
 * equal to the words they actually run. Never returns null — segments handed
 * here already passed the scanner's quote balance.
 */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < text.length) {
    while (i < text.length && isWhitespaceChar(text[i] ?? '')) i++
    if (i >= text.length) break
    const start = i
    let value = ''
    let quote: "'" | '"' | undefined
    while (i < text.length) {
      const ch = text[i] ?? ''
      if (quote === undefined && isWhitespaceChar(ch)) break
      if (quote === undefined && (ch === "'" || ch === '"')) {
        quote = ch
        i++
        continue
      }
      if (quote === ch) {
        quote = undefined
        i++
        continue
      }
      if (ch === '\\' && quote !== "'" && i + 1 < text.length) {
        value += text[i + 1] ?? ''
        i += 2
        continue
      }
      value += ch
      i++
    }
    tokens.push({ value, start, end: i })
  }
  return tokens
}

/** builtin.md 判定表, readonly column: these command words are read-only. */
export const READONLY_WORDS: ReadonlySet<string> = new Set([
  'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'echo', 'pwd', 'which',
  // 〔2026-12-04 补〕只读词扩充, plain additions. The conditional words `awk`,
  // `sed`, bare `env` and — since the sort 输出目标 amendment〔2026-12-04 补〕
  // — `sort` are handled in `classifyWordTable`.
  'test', '[', 'stat', 'file', 'du', 'df', 'realpath', 'readlink', 'basename',
  'dirname', 'type', 'printf', 'date', 'uname', 'uniq', 'cut',
  'jq', 'tree', 'diff', 'cmp', 'md5', 'shasum',
])

/** builtin.md 判定表, write column: single-word commands that write or build. */
export const WRITE_WORDS: ReadonlySet<string> = new Set([
  'rm', 'mv', 'cp', 'mkdir', 'touch', 'chmod', 'chown',
  'make', 'python', 'pip', 'cargo', 'go', 'brew',
])

/** builtin.md 判定表, write column: `git` sub-commands with write effect. */
export const GIT_WRITE_SUBS: ReadonlySet<string> = new Set([
  'commit', 'push', 'pull', 'checkout', 'reset', 'merge', 'rebase',
])

/** builtin.md 判定表, readonly column: `git` sub-commands that only read. */
export const GIT_READONLY_SUBS: ReadonlySet<string> = new Set([
  'status', 'log', 'diff', 'show',
  // 〔2026-12-04 补〕 additions; `git remote` needs `-v` (isGitReadonlyForm).
  'rev-parse', 'ls-files', 'describe', 'blame',
])

/** builtin.md 判定表, write column: package-manager invocations that mutate. */
export const PACKAGE_MANAGERS: ReadonlySet<string> = new Set(['npm', 'pnpm', 'yarn'])
export const PACKAGE_MANAGER_WRITE_SUBS: ReadonlySet<string> = new Set(['install', 'add', 'remove', 'run'])

/** Prefixes stripped from every sub-command before the table lookup. */
export const WRAPPERS: ReadonlySet<string> = new Set(['sudo', 'env', 'nohup', 'time', 'command', 'exec'])

/** `NAME=VALUE` at the head of a sub-command (value already separator-free). */
export const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

/**
 * True when the sub-command text carries command substitution (`$( … )` or
 * backticks). Such a sub-command escalates to `unknown` — the final verdict
 * has no unknown class, so it can only lower a readonly word's
 * classification, never raise a write word's. Redirections are deliberately
 * NOT flagged here: command-policy.ts strips the transparent ones and classes
 * the rest as write.
 */
export function hasCommandSubstitution(text: string): boolean {
  let inSingle = false
  let inDouble = false
  let i = 0
  while (i < text.length) {
    const ch = text[i] ?? ''
    if (inSingle) {
      // Inside single quotes nothing is active, not even a backslash.
      if (ch === "'") inSingle = false
      i++
      continue
    }
    if (ch === "'" && !inDouble) {
      inSingle = true
      i++
      continue
    }
    if (ch === '\\' && i + 1 < text.length) {
      i += 2
      continue
    }
    if (ch === '"') {
      inDouble = !inDouble
      i++
      continue
    }
    if (ch === '`') return true
    if (ch === '$' && text[i + 1] === '(') return true
    i++
  }
  return false
}

/** `git` is readonly exactly for the spec's status-style read-only forms. */
function isGitReadonlyForm(words: readonly string[]): boolean {
  const sub = words[1]
  if (sub === undefined) return false
  // 〔2026-12-13 补〕 `--output` writes the sub-command's result to a file.
  if (words.some((word) => word.startsWith('--output'))) return false
  if (GIT_READONLY_SUBS.has(sub)) return true
  if (sub === 'branch') return words.slice(2).some((word) => word === '--list')
  // 〔2026-12-04 补〕: `git remote -v` only; bare `git remote` and
  // `git remote <sub> …` stay write.
  return sub === 'remote' && words.length === 3 && words[2] === '-v'
}

/**
 * 〔2026-12-04 补〕 `awk` is readonly only when its text (options and program)
 * carries no `system(`, no `print >` and no `|` — each of those runs or
 * writes something outside awk's read-only stream filter role. The scan is
 * deliberately whole-text and conservative; anything borderline fails to
 * `write`. That includes every `>`: awk's output redirection (`print > f`,
 * `printf … > f`, `print (…) > f`, `>>`) and its comparison operator share
 * the character, and the scanner cannot tell one from the other, so a
 * readonly verdict never rests on a `>` it did not judge.
 */
function awkProgramIsRead(args: string): boolean {
  return !args.includes('system(') && !args.includes('>') && !args.includes('|')
}

/** Walks a `sed` script and reports `w`/`W` (write file), `i` (insert) or `e` (execute). */
function sedScriptHasDangerousCommand(script: string): boolean {
  let i = 0
  while (i < script.length) {
    const ch = script[i] ?? ''
    // Separators, negation, address punctuation and the `$` last-line address.
    if (isWhitespaceChar(ch) || ch === ';' || ch === '{' || ch === '}' || ch === '!' || ch === ',' || ch === '~' || ch === '+' || ch === '$') {
      i++
      continue
    }
    if (ch >= '0' && ch <= '9') {
      while (i < script.length && (script[i] ?? '') >= '0' && (script[i] ?? '') <= '9') i++
      continue
    }
    if (ch === '/') {
      i = skipDelimited(script, i + 1, '/') + 1
      continue
    }
    if (ch === '\\' && i + 1 < script.length) {
      const delim = script[i + 1] ?? '/'
      i = skipDelimited(script, i + 2, delim) + 1
      continue
    }
    if (ch === '#') {
      while (i < script.length && script[i] !== '\n') i++
      continue
    }
    if (ch === 's' || ch === 'y') {
      const delim = script[i + 1] ?? ''
      if (delim === '' || /[A-Za-z0-9\\]/.test(delim)) {
        i++
        continue
      }
      let j = skipDelimited(script, i + 2, delim) + 1
      j = skipDelimited(script, j, delim) + 1
      let flags = ''
      while (j < script.length && /[A-Za-z0-9]/.test(script[j] ?? '')) {
        flags += script[j]
        j++
      }
      // s-flags `e` evaluates, `w file` writes — both escape the read-only role.
      if (flags.includes('e') || flags.includes('w')) return true
      i = j
      continue
    }
    if (ch === 'w' || ch === 'W') return true // `w file` / GNU `W file`: both write
    if (ch === 'i') return true // insert text (builtin.md lists `i` as a write flag)
    if (ch === 'e') return true // GNU `e command`: executes
    if (ch === 'r' || ch === 'R') {
      i = skipOneWord(script, i + 1)
      continue
    }
    if (ch === 'b' || ch === 't' || ch === 'T' || ch === ':') {
      i = skipOneWord(script, i + 1)
      continue
    }
    i++
  }
  return false
}

/** Index of the closing `delim` (or end of text); backslash escapes skipped. */
function skipDelimited(text: string, from: number, delim: string): number {
  let i = from
  while (i < text.length) {
    const ch = text[i] ?? ''
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === delim) return i
    i++
  }
  return text.length
}

/** Skips one whitespace-delimited word (a filename or label operand). */
function skipOneWord(text: string, from: number): number {
  let i = from
  while (i < text.length && isWhitespaceChar(text[i] ?? '')) i++
  while (i < text.length && !isWhitespaceChar(text[i] ?? '') && text[i] !== ';' && text[i] !== '\n') i++
  return i
}

/**
 * 〔2026-12-04 补〕 `sed` is readonly exactly when it runs quiet (`-n`), without
 * in-place / expression / script-file flags and without a `w`/`i`/`e` command
 * in its script. Flags are checked letter-wise so attached forms (`-ni`,
 * `-ne`, `-i.bak`, `--in-place`) fail closed too; `-f`/`--file` and
 * `--expression=…` are rejected outright because their script text cannot be
 * inspected here. Only the first operand word is the script; the remaining
 * operands are input filenames and are not scanned.
 */
function sedIsRead(args: string): boolean {
  let quiet = false
  let script: string | undefined
  for (const token of tokenize(args)) {
    const value = token.value
    if (value.startsWith('-')) {
      if (value.startsWith('--expression') || value.startsWith('--file') || value.startsWith('--in-place')) return false
      const letters = value.replace(/^-+/, '').replace(/[^A-Za-z].*$/, '')
      if (letters.includes('i') || letters.includes('e') || letters.includes('f') || letters.includes('w')) return false
      if (letters.includes('n')) quiet = true
      continue
    }
    if (script === undefined) script = value
  }
  if (!quiet || script === undefined) return false
  return !sedScriptHasDangerousCommand(script)
}

/**
 * 〔2026-12-04 补〕 sort 输出目标: `sort` is readonly exactly when it names
 * no output file — `-o` (standalone `-o file`, attached `-ofile`, or the `o`
 * letter inside combined short flags like `-nro`) and `--output`
 * (`--output=file`, bare `--output file`) all write the sorted result to a
 * file. Anything else (`-n`, `-u`, `-k2 -r`, …) stays read-only. Fail
 * closed: any `--output`-prefixed long flag counts as an output target, and
 * every short-flag group carrying the letter `o` does too.
 */
function sortIsRead(args: string): boolean {
  for (const token of tokenize(args)) {
    const value = token.value
    if (value.startsWith('--output')) return false
    if (value.startsWith('-')) {
      const letters = value.replace(/^-+/, '').replace(/[^A-Za-z].*$/, '')
      if (letters.includes('o')) return false
    }
  }
  return true
}

/**
 * 〔2026-12-13 补〕 find 执行与写动作: `find` is readonly only when it names
 * no action — `-delete`, `-exec`, `-execdir`, `-ok`, `-okdir` run a command,
 * `-fprint`, `-fprint0`, `-fprintf`, `-fls` write a file. A readonly verdict
 * runs without approval in every sandbox, so `find . -delete` used to be let
 * through whole. The actions are matched as whole words; fail closed.
 */
const FIND_ACTION_WORDS: ReadonlySet<string> = new Set([
  '-delete',
  '-exec',
  '-execdir',
  '-ok',
  '-okdir',
  '-fprint',
  '-fprint0',
  '-fprintf',
  '-fls',
])

function findIsRead(args: string): boolean {
  for (const token of tokenize(args)) {
    if (FIND_ACTION_WORDS.has(token.value)) return false
  }
  return true
}

/**
 * 〔2026-12-13 补 · 代码审查〕 rg 预处理器: `rg --pre COMMAND` and
 * `rg --hostname-bin COMMAND` run COMMAND for every searched file / hostname.
 * `rg` is readonly only when no word starts with one of them (`--pre=x` and
 * bare `--pre x` alike; fail closed on the prefix). Plain searches stay read.
 */
function rgIsRead(args: string): boolean {
  for (const token of tokenize(args)) {
    if (token.value.startsWith('--pre') || token.value.startsWith('--hostname-bin')) return false
  }
  return true
}

/**
 * 〔2026-12-13 补 · 代码审查〕 awk 程序文件: `awk -f FILE` / `--file FILE`
 * reads the program from a file, where the `system(` / `print >` scan above
 * cannot see it. `awk` with a program file is write; fail closed on every
 * `--file`-prefixed word and every short-flag group carrying the letter `f`.
 */
function awkNamesProgramFile(args: string): boolean {
  for (const token of tokenize(args)) {
    const value = token.value
    if (value.startsWith('--file')) return true
    if (value.startsWith('-') && !value.startsWith('--')) {
      const letters = value.slice(1).replace(/[^A-Za-z].*$/, '')
      if (letters.includes('f')) return true
    }
  }
  return false
}

/**
 * builtin.md 判定表 (constant table, looked up on the sub-command's first
 * word): the readonly words and git read-only forms are `readonly`; the write
 * words, the git/package-manager write forms and anything outside the table
 * are `write` (fail closed). Command substitution escalates to `unknown`
 * before the table is consulted. The conditional words `awk`, `sed` and bare
 * `env` (〔2026-12-04 补〕: bare `env` prints the environment and mutates
 * nothing — still read; with arguments it is a wrapper prefix stripped by the
 * splitter) carry extra checks here.
 */
export function classifyWordTable(text: string): SubcommandVerdict {
  if (hasCommandSubstitution(text)) return 'unknown'
  const tokens = tokenize(text)
  const words = tokens.map((token) => token.value)
  const first = words[0]
  if (first === undefined) return 'write'
  // `find` and `rg` are in the readonly table but conditional (`findIsRead`, `rgIsRead`).
  // 〔2026-12-29 补 · 安全审查〕 `tree` joins the conditional words: `-o`/`--output`
  // write the listing to a file, the same output-target rule `sort` has.
  if (READONLY_WORDS.has(first) && first !== 'find' && first !== 'rg' && first !== 'tree') return 'readonly'
  if (first === 'env' && words.length === 1) return 'readonly'
  if (first === 'git' && isGitReadonlyForm(words)) return 'readonly'
  const args = text.slice(tokens[0]?.end ?? text.length)
  if (first === 'awk' && awkProgramIsRead(args) && !awkNamesProgramFile(args)) return 'readonly'
  if (first === 'sed' && sedIsRead(args)) return 'readonly'
  if ((first === 'sort' || first === 'tree') && sortIsRead(args)) return 'readonly'
  if (first === 'find' && findIsRead(args)) return 'readonly'
  if (first === 'rg' && rgIsRead(args)) return 'readonly'
  // The write table (and every table miss with it) fails closed to write.
  if (WRITE_WORDS.has(first)) return 'write'
  if (first === 'git' && words[1] !== undefined && GIT_WRITE_SUBS.has(words[1] ?? '')) return 'write'
  if (first === 'git') return 'write'
  if (PACKAGE_MANAGERS.has(first) && words[1] !== undefined && PACKAGE_MANAGER_WRITE_SUBS.has(words[1] ?? '')) {
    return 'write'
  }
  return 'write'
}
