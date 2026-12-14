/// <reference types="node" />

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createNodeFsPort, createSqliteStore } from '@infinia/v2-adapters'
import { SkillService, noopLogger, snapshotToChatTools } from '@infinia/v2-agent'
import type { ComputerPort } from '@infinia/v2-protocol'
import { afterAll, describe, expect, it } from 'vitest'

import { createSystemClock } from '../ports/clock.js'
import { createToolRegistry } from './tools.js'

/**
 * S-26 R1/E11 (card C1): the shared registry registers the `computer` tool
 * exactly when the composition root's services carry the port — without it
 * the model-facing snapshot has no `computer` (the E11 unsupported-platform
 * shape), with a port it projects the discriminated argument schema.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-host-tools-computer-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** A port the registry never calls here; every method is a loud refusal. */
class UnusedComputerPort implements ComputerPort {
  async status(): Promise<never> {
    throw new Error('the registry must not call the port during registration')
  }
  async requestAccess(): Promise<never> {
    throw new Error('unreachable')
  }
  async listApps(): Promise<never> {
    throw new Error('unreachable')
  }
  async open(): Promise<never> {
    throw new Error('unreachable')
  }
  async observe(): Promise<never> {
    throw new Error('unreachable')
  }
  async act(): Promise<never> {
    throw new Error('unreachable')
  }
  async stop(): Promise<void> {}
}

/** The registry's model-facing tool list with/without the port service. */
function modelFacingTools(computer: ComputerPort | undefined) {
  const store = createSqliteStore(':memory:')
  try {
    const skills = new SkillService({
      fs: createNodeFsPort(),
      logger: noopLogger,
      dataDir: root,
      builtinRoot: null,
      workspaceRoot: root,
    })
    const registry = createToolRegistry(
      {},
      { store, clock: createSystemClock(), skills, ...(computer === undefined ? {} : { computer }) },
    )
    return snapshotToChatTools(registry.snapshot())
  } finally {
    store.close()
  }
}

describe('createToolRegistry — the computer tool follows the port service (S-26 R1/E11)', () => {
  it('the snapshot carries no computer when the service is absent', () => {
    const names = modelFacingTools(undefined).map((tool) => tool.name)
    expect(names).not.toContain('computer')
  })

  it('the snapshot carries computer with the discriminated schema when the port is wired', () => {
    const computer = modelFacingTools(new UnusedComputerPort()).find((tool) => tool.name === 'computer')
    if (computer === undefined) throw new Error('computer was not projected to the model')
    // The discriminated union serializes as `oneOf` of member objects, each
    // discriminated by the `action` constant.
    const members = computer.parameters['oneOf']
    if (!Array.isArray(members)) throw new Error('computer parameters carry no oneOf union')
    const actions = members.flatMap((member): string[] => {
      if (member === null || typeof member !== 'object' || Array.isArray(member)) return []
      const properties = member['properties']
      if (properties === null || typeof properties !== 'object' || Array.isArray(properties)) return []
      const action = properties['action']
      if (action === null || typeof action !== 'object' || Array.isArray(action)) return []
      const constant = action['const']
      return typeof constant === 'string' ? [constant] : []
    })
    expect(actions).toEqual(expect.arrayContaining(['observe', 'click', 'type', 'release']))
  })
})
