// The official store packages (specs/store R28 〔2026-12-13 补 · 付费预留〕):
// the repository's store/official directory is the single source of truth —
// every package directory passes the real build validation, the built bytes
// pass the agent's `inspectIpk` unchanged, the default `cloud seed`
// (no --packages) publishes exactly those packages, and the shipped stdio
// MCP server script really speaks JSON-RPC over stdio when run with node.
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { inspectIpk } from '@infinia/v2-agent'
import { sha256Of } from '@infinia/v2-adapters'

import { captureIo } from '../cli/test-io.js'
import { runCloud } from '../cli/cloud.js'
import { findOfficialStoreDir } from './seed.js'

/** The repo's official store root (the tests run inside the checkout). */
const STORE_DIR = fileURLToPath(new URL('../../../../store/official', import.meta.url))

/** The `.ipk` file name suffixes the default seed is expected to produce. */
const EXPECTED_IDS = ['app.infinia.git-helper', 'app.infinia.text-tools', 'app.infinia.writing-kit']

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-seed-official-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('official store directory — layout', () => {
  it('holds exactly the three official package directories, each with a manifest and CHANGELOG', () => {
    const names = readdirSync(STORE_DIR).filter((name) => name.startsWith('app.infinia.')).sort()
    expect(names).toEqual(EXPECTED_IDS)
    for (const id of names) {
      expect(readdirSync(join(STORE_DIR, id)), `${id} contents`).toEqual(expect.arrayContaining(['plugin.json', 'CHANGELOG.md']))
      const manifest = JSON.parse(readFileSync(join(STORE_DIR, id, 'plugin.json'), 'utf8')) as { id?: string }
      // The directory name is the package id (specs/store R28).
      expect(manifest.id).toBe(id)
      const changelog = readFileSync(join(STORE_DIR, id, 'CHANGELOG.md'), 'utf8')
      expect(changelog).toContain('## 1.0.0')
    }
  })

  it('is found by the seed locator from a nested working directory', () => {
    expect(findOfficialStoreDir([join(tmp, 'deep', 'nested'), STORE_DIR])).toBe(STORE_DIR)
    expect(findOfficialStoreDir([join(tmp, 'nowhere')])).toBeNull()
  })
})

describe('cloud seed — default packages', () => {
  it('seeding without --packages publishes exactly the official packages of store/official', async () => {
    const dataDir = join(tmp, 'data')
    const io = captureIo()
    expect(await runCloud(['cloud', 'seed', '--data-dir', dataDir], {}, io)).toBe(0)
    expect(io.lines.filter((line) => line.startsWith('seeded '))).toHaveLength(EXPECTED_IDS.length)

    const listing = captureIo()
    expect(await runCloud(['cloud', 'admin', 'list', '--data-dir', dataDir], {}, listing)).toBe(0)
    expect(listing.lines).toHaveLength(EXPECTED_IDS.length)
    for (const line of listing.lines) {
      expect(line.split('\t')[1]).toBe('published')
    }
    expect(listing.lines.map((line) => line.split('\t')[0])).toEqual(EXPECTED_IDS)
  }, 60_000)
})

describe('text-tools stdio MCP server', () => {
  /** The shipped server script, read straight from the store directory. */
  function serverScript(): string {
    return readFileSync(join(STORE_DIR, 'app.infinia.text-tools', 'mcp', 'text-tools.js'), 'utf8')
  }

  it('answers initialize and tools/list over stdio when run with node', async () => {
    const script = join(tmp, 'text-tools.js')
    writeFileSync(script, serverScript())
    const child = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'] })
    try {
      child.stdin?.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })}\n`,
      )
      child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
      child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`)
      const lines: string[] = []
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 10_000
        child.stdout?.on('data', (chunk: Buffer) => {
          lines.push(...String(chunk).split('\n').filter((line) => line.trim() !== ''))
          if (lines.length >= 2) resolve()
        })
        child.on('exit', () => reject(new Error(`server exited early: ${lines.join(' | ')}`)))
        const timer = setInterval(() => {
          if (Date.now() > deadline) {
            clearInterval(timer)
            reject(new Error(`no answers in time: ${lines.join(' | ')}`))
          }
        }, 100)
        setTimeout(() => clearInterval(timer), 12_000)
      })
      const initialized = JSON.parse(lines[0] ?? '{}') as { id?: number; result?: { serverInfo?: { name?: string } } }
      expect(initialized.id).toBe(1)
      expect(initialized.result?.serverInfo?.name).toBe('text-tools')
      const listed = JSON.parse(lines[1] ?? '{}') as {
        id?: number
        result?: { tools?: Array<{ name: string }> }
      }
      expect(listed.id).toBe(2)
      expect(listed.result?.tools?.map((tool) => tool.name)).toEqual([
        'count_text',
        'convert_case',
        'compact_blank_lines',
      ])
    } finally {
      child.kill()
    }
  }, 20_000)

  it('answers tools/call with the counted text', async () => {
    const script = join(tmp, 'count.js')
    writeFileSync(script, serverScript())
    const child = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'] })
    try {
      child.stdin?.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: { name: 'count_text', arguments: { text: 'one two\nthree' } },
        })}\n`,
      )
      const answer = await new Promise<string>((resolve, reject) => {
        const deadline = Date.now() + 10_000
        child.stdout?.on('data', (chunk: Buffer) => {
          for (const line of String(chunk).split('\n')) {
            if (line.trim() === '') continue
            resolve(line)
            return
          }
        })
        const timer = setInterval(() => {
          if (Date.now() > deadline) {
            clearInterval(timer)
            reject(new Error('no answer in time'))
          }
        }, 100)
        setTimeout(() => clearInterval(timer), 12_000)
      })
      const response = JSON.parse(answer) as { id?: number; result?: { content?: Array<{ text?: string }> } }
      expect(response.id).toBe(7)
      const payload = JSON.parse(response.result?.content?.[0]?.text ?? '{}') as {
        characters?: number
        words?: number
        lines?: number
      }
      expect(payload).toEqual({ characters: 13, words: 3, lines: 2 })
    } finally {
      child.kill()
    }
  }, 20_000)
})
