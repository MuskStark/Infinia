import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { publishedFiles, runPipeline } from './pipeline.js'

/**
 * Pipeline behaviour on fixture trees: gates (structure, bilingual, content,
 * links) and the atomic publish contract — a red build must leave the
 * previously published output untouched.
 */

const ROOTS: string[] = []

function fixture(): string {
  const root = join(tmpdir(), `infinia-docs-test-${Math.random().toString(36).slice(2)}`)
  ROOTS.push(root)
  return root
}

afterEach(() => {
  for (const root of ROOTS.splice(0)) rmSync(root, { recursive: true, force: true })
})

function writePage(root: string, rel: string, body: string): void {
  const full = join(root, 'src', rel)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, body)
}

function longPage(title: string, body: string): string {
  const filler = 'Real documentation content long enough to clear the visibility threshold. '.repeat(3)
  return `---\ntitle: ${title}\naudience: end-user\n---\n\n${body}\n\n${filler}\n`
}

/** A minimal green tree: one monolingual section (mcp) plus bilingual cli. */
function greenTree(root: string): void {
  writePage(root, 'en/mcp/index.md', longPage('MCP', '[servers](servers)'))
  writePage(root, 'en/mcp/servers.md', longPage('Servers', 'Connect servers here.\n\n[home](index)'))
  for (const lang of ['en', 'zh']) {
    writePage(root, `${lang}/cli/index.md`, longPage(lang === 'en' ? 'CLI' : '命令行', 'Serve and package.'))
  }
}

describe('runPipeline', () => {
  it('publishes a green tree with directory-form pages and a root redirect', () => {
    const root = fixture()
    greenTree(root)
    const result = runPipeline({ packageRoot: root, outDir: join(root, 'out') })
    expect(result.ok).toBe(true)
    expect(result.pageCount).toBe(4)
    const site = join(root, 'out', 'site')
    expect(readFileSync(join(site, 'index.html'), 'utf8')).toContain('url=./mcp/')
    expect(existsSync(join(site, 'mcp', 'servers', 'index.html'))).toBe(true)
    expect(existsSync(join(site, 'zh', 'cli', 'index.html'))).toBe(true)
  })

  it('falls back to the English page for zh links into mirrorless sections', () => {
    const root = fixture()
    greenTree(root)
    // Add an mcp page to the zh tree linking into configuration (no zh tree),
    // plus its bilingual counterpart so the cli rule stays out of the way.
    writePage(root, 'zh/configuration/index.md', longPage('配置', 'see [mcp](../mcp/index)'))
    writePage(root, 'en/configuration/index.md', longPage('Configuration', 'see [mcp](../mcp/index)'))
    const result = runPipeline({ packageRoot: root, outDir: join(root, 'out') })
    expect(result.ok).toBe(true)
    const zhHtml = readFileSync(join(root, 'out', 'site', 'zh', 'configuration', 'index.html'), 'utf8')
    // The zh tree has no zh/mcp pages, so the link resolves to the English page.
    expect(zhHtml).toContain('<a href="../../mcp/">')
  })

  it('rewrites authored links to final relative hrefs', () => {
    const root = fixture()
    greenTree(root)
    runPipeline({ packageRoot: root, outDir: join(root, 'out') })
    const html = readFileSync(join(root, 'out', 'site', 'mcp', 'servers', 'index.html'), 'utf8')
    // The authored `[home](index)` targets the section landing page.
    expect(html).toContain('<a href="../">home</a>')
    expect(html).toContain('<a href="./" class="active">Servers</a>')
    const zhHtml = readFileSync(join(root, 'out', 'site', 'zh', 'cli', 'index.html'), 'utf8')
    expect(zhHtml).toContain('lang-switch')
  })

  it('rejects an unknown top-level section', () => {
    const root = fixture()
    greenTree(root)
    writePage(root, 'en/faq/index.md', longPage('FAQ', 'nothing'))
    const result = runPipeline({ packageRoot: root, outDir: join(root, 'out') })
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.message.includes('unknown top-level section: faq'))).toBe(true)
  })

  it('enforces the bilingual requirement for the cli section', () => {
    const root = fixture()
    greenTree(root)
    rmSync(join(root, 'src', 'zh', 'cli'), { recursive: true, force: true })
    const result = runPipeline({ packageRoot: root, outDir: join(root, 'out') })
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.message.includes('counterpart page'))).toBe(true)
  })

  it('a red build leaves the previously published output untouched', () => {
    const root = fixture()
    greenTree(root)
    const outDir = join(root, 'out')
    expect(runPipeline({ packageRoot: root, outDir }).ok).toBe(true)
    const before = publishedFiles(outDir)
    writePage(root, 'en/mcp/broken.md', longPage('Broken', 'see [missing](no-such-page)'))
    const result = runPipeline({ packageRoot: root, outDir })
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.message.includes('internal link target not found'))).toBe(true)
    expect(publishedFiles(outDir)).toEqual(before)
    expect(existsSync(join(outDir, '.staging'))).toBe(false)
  })
})
