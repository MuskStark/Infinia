/// <reference types="node" />

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { Clock, LogEntry } from '@infinia/v2-protocol'

import { createDualLogger, createStdLogger, LOG_FILE_NAME, LOG_MESSAGE_MAX_CHARS, LOG_ROTATED_NAME, TRUNCATION_SUFFIX } from './logger.js'

/**
 * S-14 rules R21/R22/R25/R26 at the adapter level: dual write (stderr line
 * + JSONL file), the R25 truncation marker, single-generation rotation
 * (E27, exercised against a small fake threshold) and the stderr failure
 * report when the file sink breaks.
 */

const roots: string[] = []

function freshLogsDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'infinia-logs-'))
  roots.push(root)
  const logsDir = join(root, 'logs')
  mkdirSync(logsDir, { recursive: true })
  return logsDir
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
  }
})

function fakeClock(): Clock {
  return {
    now: () => Date.parse('2026-12-03T08:00:00.000Z'),
    setTimeout: () => ({ cancel: () => undefined }),
    clearTimeout: () => undefined,
  }
}

function fileLines(logsDir: string, name = LOG_FILE_NAME): LogEntry[] {
  return readFileSync(join(logsDir, name), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as LogEntry)
}

describe('createDualLogger', () => {
  it('E23: writes one stderr record and one JSONL line with exactly ts/level/scope/message', () => {
    const logsDir = freshLogsDir()
    const stderr: string[] = []
    const logger = createDualLogger({ logsDir, clock: fakeClock(), stderr: (line) => stderr.push(line) })
    logger.info('hello', { scope: 'mcp' })
    expect(stderr).toHaveLength(1)
    expect(JSON.parse(stderr[0] ?? '{}')).toEqual({
      level: 'info',
      message: 'hello',
      fields: { scope: 'mcp' },
    })
    expect(fileLines(logsDir)).toEqual([
      { ts: '2026-12-03T08:00:00.000Z', level: 'info', scope: 'mcp', message: 'hello' },
    ])
  })

  it('derives the scope from child logger fields; absent scope is an empty string', () => {
    const logsDir = freshLogsDir()
    const logger = createDualLogger({ logsDir, clock: fakeClock(), stderr: () => undefined })
    logger.child({ scope: 'skills' }).warn('scanning')
    logger.debug('bare')
    expect(fileLines(logsDir)).toEqual([
      { ts: '2026-12-03T08:00:00.000Z', level: 'warn', scope: 'skills', message: 'scanning' },
      { ts: '2026-12-03T08:00:00.000Z', level: 'debug', scope: '', message: 'bare' },
    ])
  })

  it('E26: truncates a 2500-character message at 2000 chars with the in-text marker', () => {
    const logsDir = freshLogsDir()
    const logger = createDualLogger({ logsDir, clock: fakeClock(), stderr: () => undefined })
    const long = 'x'.repeat(2500)
    logger.error(long)
    const [stored] = fileLines(logsDir)
    expect(stored?.message).toBe('x'.repeat(LOG_MESSAGE_MAX_CHARS) + TRUNCATION_SUFFIX)
    expect(stored?.message.length).toBe(LOG_MESSAGE_MAX_CHARS + TRUNCATION_SUFFIX.length)
    expect(stored?.level).toBe('error')
    expect(stored?.scope).toBe('')
  })

  it('E27: rotates past the fake size threshold, keeping exactly one generation', () => {
    const logsDir = freshLogsDir()
    writeFileSync(join(logsDir, LOG_ROTATED_NAME), 'stale previous generation\n', 'utf8')
    const logger = createDualLogger({ logsDir, clock: fakeClock(), stderr: () => undefined, maxBytes: 120 })
    logger.info('first entry with a reasonably long payload')
    logger.info('second entry with a reasonably long payload')
    logger.info('third entry after the threshold was crossed')
    const names = readdirSync(logsDir).sort()
    expect(names).toEqual([LOG_FILE_NAME, LOG_ROTATED_NAME])
    const rotated = fileLines(logsDir, LOG_ROTATED_NAME)
    expect(rotated.map((entry) => entry.message)).toEqual([
      'first entry with a reasonably long payload',
      'second entry with a reasonably long payload',
    ])
    expect(fileLines(logsDir).map((entry) => entry.message)).toEqual([
      'third entry after the threshold was crossed',
    ])
    expect(rotated.some((entry) => entry.message.includes('stale'))).toBe(false)
  })

  it('R26: a broken file sink is reported on stderr without throwing', () => {
    const root = mkdtempSync(join(tmpdir(), 'infinia-logs-broken-'))
    roots.push(root)
    const logsDir = join(root, 'logs')
    mkdirSync(logsDir, { recursive: true })
    const stderr: string[] = []
    const logger = createDualLogger({ logsDir, clock: fakeClock(), stderr: (line) => stderr.push(line) })
    // Break the sink after construction: replace the directory with a file.
    rmSync(logsDir, { recursive: true, force: true })
    writeFileSync(logsDir, 'not a directory', 'utf8')
    expect(() => logger.warn('survives')).not.toThrow()
    expect(stderr.some((line) => line.includes('log write failed'))).toBe(true)
  })
})

describe('createStdLogger (migrated from the composition root)', () => {
  it('writes stderr JSON records with child fields merged', () => {
    const stderr: string[] = []
    const original = process.stderr.write
    process.stderr.write = ((line: string) => {
      stderr.push(line)
      return true
    }) as typeof process.stderr.write
    try {
      createStdLogger({ service: 'cli' }).child({ scope: 'mcp' }).error('boom')
    } finally {
      process.stderr.write = original
    }
    expect(stderr).toHaveLength(1)
    expect(JSON.parse(stderr[0] ?? '{}')).toEqual({
      level: 'error',
      message: 'boom',
      fields: { service: 'cli', scope: 'mcp' },
    })
  })
})
