#!/usr/bin/env node
/**
 * check-boundaries — validates import direction and forbidden specifiers
 * against `architecture.json` (plan §2.1 layering, §2.3 rules 1–4; card R0.2).
 *
 * Usage:
 *   node scripts/check-boundaries.mjs [--root <dir>] [--policy <file>]
 *
 *   --root <dir>    Treat <dir> as the parent directory of every module root,
 *                   e.g. --root /tmp/x makes module "protocol" live at
 *                   /tmp/x/packages/protocol and "infinia" at /tmp/x/apps/infinia.
 *                   Without it the repository root (parent of scripts/) is used.
 *   --policy <file> Path to the policy file. Default: <base>/architecture.json.
 *
 * Per module (steps from card R0.2):
 *   1. Walk the module roots for .ts/.tsx/.mts files, excluding *.test.* and
 *      dist/. Roots that do not exist count as empty.
 *   2. Extract specifiers from `import … from`, `export … from`,
 *      `import('…')` and bare `import '…'` statements.
 *   3. Attribute each specifier: relative paths are resolved to a real file
 *      and belong to whatever module contains that file; workspace package
 *      names are mapped through the `name` field of the package.json in each
 *      root (missing file = no mapping); other bare specifiers are checked
 *      against the module's forbiddenSpecifiers.
 *   4. A target module outside mayImport is a violation. Self-imports are fine.
 *   5. Any tsconfig*.json inside the roots that declares "paths" is a
 *      violation (plan §2.3 rule 4).
 *   6. Violations are printed to stderr; exit code 1 if any, else 0.
 *
 * Known limitations: the forbiddenSpecifiers content scan also matches inside
 * comments and string literals (conservative by design); unresolvable relative
 * imports and unknown bare/workspace specifiers are skipped, not reported.
 *
 * No dependencies: node:fs + node:path only.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts'])
const SKIP_DIRECTORIES = new Set(['dist', 'node_modules'])

function usageError(message) {
  process.stderr.write(`check-boundaries: ${message}\n`)
  process.exit(2)
}

function parseArgs(argv) {
  const args = { root: null, policy: null }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--root') {
      const value = argv[++i]
      if (value === undefined) usageError('--root requires a directory argument')
      args.root = value
    } else if (arg === '--policy') {
      const value = argv[++i]
      if (value === undefined) usageError('--policy requires a file argument')
      args.policy = value
    } else {
      usageError(`unknown argument: ${arg}`)
    }
  }
  return args
}

function loadPolicy(policyPath) {
  if (!existsSync(policyPath)) usageError(`policy file not found: ${policyPath}`)
  let parsed
  try {
    parsed = JSON.parse(readFileSync(policyPath, 'utf8'))
  } catch (error) {
    usageError(`policy file is not valid JSON: ${policyPath} (${error.message})`)
  }
  if (!Array.isArray(parsed?.modules)) usageError('policy file must be { modules: [...] }')
  const byId = new Set()
  for (const mod of parsed.modules) {
    if (typeof mod?.id !== 'string' || !Array.isArray(mod?.roots)) {
      usageError('each module needs string "id" and array "roots"')
    }
    byId.add(mod.id)
  }
  for (const mod of parsed.modules) {
    for (const dep of mod.mayImport ?? []) {
      if (!byId.has(dep)) usageError(`module '${mod.id}' mayImport unknown module '${dep}'`)
    }
  }
  return parsed.modules
}

function normalizeRoot(root) {
  // "packages/protocol/**" and "packages/protocol/" both mean the directory.
  return root.replace(/\/\*\*$/, '').replace(/\/$/, '')
}

function buildModules(policyModules, base) {
  return policyModules.map((mod) => {
    const absRoots = mod.roots.map((root) => join(base, normalizeRoot(root)))
    const forbidden = (mod.forbiddenSpecifiers ?? []).map((raw) => ({
      raw,
      re: new RegExp(raw),
    }))
    return { ...mod, mayImport: mod.mayImport ?? [], absRoots, forbidden }
  })
}

function collectFiles(rootDir) {
  const sources = []
  const tsconfigs = []
  if (!existsSync(rootDir)) return { sources, tsconfigs }
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRECTORIES.has(entry.name)) continue
        visit(full)
      } else if (entry.isFile()) {
        if (/\.test\./.test(entry.name)) continue
        if (SOURCE_EXTENSIONS.has(extname(entry.name))) sources.push(full)
        else if (/^tsconfig.*\.json$/.test(entry.name)) tsconfigs.push(full)
      }
    }
  }
  visit(rootDir)
  return { sources, tsconfigs }
}

function buildWorkspaceNameMap(modules) {
  const nameToModule = new Map()
  for (const mod of modules) {
    for (const rootDir of mod.absRoots) {
      const pkgPath = join(rootDir, 'package.json')
      if (!existsSync(pkgPath)) continue
      try {
        const name = JSON.parse(readFileSync(pkgPath, 'utf8'))?.name
        if (typeof name === 'string' && name.length > 0) nameToModule.set(name, mod.id)
      } catch {
        // unreadable package.json contributes no mapping (card: "文件不存在则跳过")
      }
    }
  }
  return nameToModule
}

const SPECIFIER_PATTERNS = [
  /\bimport\b[^'"]*?\bfrom\s*['"]([^'"]+)['"]/g, // import x from 'a'
  /\bimport\s*['"]([^'"]+)['"]/g, // import 'a'
  /\bexport\b[^'"]*?\bfrom\s*['"]([^'"]+)['"]/g, // export { x } from 'a' / export * from 'a'
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, // import('a')
]

function extractSpecifiers(source) {
  const found = new Set()
  for (const pattern of SPECIFIER_PATTERNS) {
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(source)) !== null) found.add(match[1])
  }
  return [...found]
}

function resolveRelative(fromFile, specifier) {
  const base = resolve(dirname(fromFile), specifier)
  const candidates = SOURCE_EXTENSIONS.has(extname(base))
    ? [base]
    : [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.mts`,
        join(base, 'index.ts'),
        join(base, 'index.tsx'),
        join(base, 'index.mts'),
      ]
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null
}

function moduleOfPath(filePath, modules) {
  let best = null
  for (const mod of modules) {
    for (const rootDir of mod.absRoots) {
      if (filePath === rootDir || filePath.startsWith(rootDir + sep)) {
        if (!best || rootDir.length > best.rootDir.length) best = { mod, rootDir }
      }
    }
  }
  return best === null ? null : best.mod.id
}

function workspaceModuleOf(specifier, nameToModule) {
  if (nameToModule.has(specifier)) return nameToModule.get(specifier)
  for (const [name, moduleId] of nameToModule) {
    if (specifier.startsWith(`${name}/`)) return moduleId
  }
  return null
}

function lineOf(lines, needle) {
  const index = lines.findIndex((line) => line.includes(needle))
  return index < 0 ? 1 : index + 1
}

function checkModule(mod, nameToModule, modules, displayBase, violations) {
  for (const rootDir of mod.absRoots) {
    const { sources, tsconfigs } = collectFiles(rootDir)
    for (const file of sources) {
      const source = readFileSync(file, 'utf8')
      const lines = source.split('\n')
      const display = relative(displayBase, file).split(sep).join('/')
      for (const specifier of extractSpecifiers(source)) {
        if (specifier.startsWith('.')) {
          const target = resolveRelative(file, specifier)
          if (target === null) continue
          const targetModule = moduleOfPath(target, modules)
          if (
            targetModule !== null &&
            targetModule !== mod.id &&
            !mod.mayImport.includes(targetModule)
          ) {
            violations.push({
              file: display,
              line: lineOf(lines, specifier),
              message: `relative import resolves into module '${targetModule}', which is not in mayImport of '${mod.id}'`,
            })
          }
          continue
        }
        const targetModule = workspaceModuleOf(specifier, nameToModule)
        if (targetModule !== null) {
          if (targetModule !== mod.id && !mod.mayImport.includes(targetModule)) {
            violations.push({
              file: display,
              line: lineOf(lines, specifier),
              message: `import of module '${targetModule}' via '${specifier}' is not in mayImport of '${mod.id}' (${mod.mayImport.join(', ') || 'nothing'})`,
            })
          }
          continue
        }
        for (const { raw, re } of mod.forbidden) {
          if (re.test(specifier)) {
            violations.push({
              file: display,
              line: lineOf(lines, specifier),
              message: `specifier '${specifier}' matches forbiddenSpecifiers pattern '${raw}' of module '${mod.id}'`,
            })
          }
        }
      }
      // Content scan: catches direct calls such as fetch( listed in forbiddenSpecifiers.
      for (const { raw, re } of mod.forbidden) {
        const match = re.exec(source)
        if (match !== null) {
          violations.push({
            file: display,
            line: lineOf(lines, match[0]),
            message: `content matches forbiddenSpecifiers pattern '${raw}' of module '${mod.id}'`,
          })
        }
      }
    }
    // Vendored upstream modules (managed: false) are imported as built packages, not compiled by us.
    if (mod.managed === false) continue
    for (const tsconfig of tsconfigs) {
      const content = readFileSync(tsconfig, 'utf8')
      if (/"paths"\s*:/.test(content)) {
        violations.push({
          file: relative(displayBase, tsconfig).split(sep).join('/'),
          line: content.split('\n').findIndex((line) => /"paths"\s*:/.test(line)) + 1,
          message: `tsconfig declares "paths" — plan §2.3 rule 4 forbids tsconfig paths`,
        })
      }
    }
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const scriptDir = dirname(fileURLToPath(import.meta.url))
  const base = args.root !== null ? resolve(args.root) : resolve(scriptDir, '..')
  const policyPath = args.policy !== null ? resolve(args.policy) : join(base, 'architecture.json')

  const modules = buildModules(loadPolicy(policyPath), base)
  const nameToModule = buildWorkspaceNameMap(modules)

  const violations = []
  let checkedFiles = 0
  for (const mod of modules) {
    for (const rootDir of mod.absRoots) checkedFiles += collectFiles(rootDir).sources.length
    checkModule(mod, nameToModule, modules, base, violations)
  }

  if (violations.length > 0) {
    for (const violation of violations) {
      process.stderr.write(`${violation.file}:${violation.line}: ${violation.message}\n`)
    }
    process.stderr.write(`check-boundaries: ${violations.length} violation(s)\n`)
    process.exit(1)
  }
  process.stdout.write(
    `check-boundaries: OK (${checkedFiles} file(s) across ${modules.length} module(s), 0 violations)\n`,
  )
}

main()
