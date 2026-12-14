import { describe, expect, it } from 'vitest'

import { FakeFsPort } from '@infinia/v2-protocol'

/**
 * Regression guard (宿主接线卡 item 4): `FakeFsPort.listDir` used to slice
 * stored keys by a fixed offset (`root.length + separator`) without checking
 * that the key actually belongs to the requested root, so every entry of a
 * same-length second root leaked into the listing. The skill service's three
 * sources (`builtin-root` / `data-dir` / workspace) are exactly such roots —
 * the S-08 card had to work around this with per-root fakes (removed with the
 * fix).
 */

describe('FakeFsPort.listDir — cross-root isolation', () => {
  it('does not leak same-named entries from another same-length root', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('data-dir', 'skills/deploy-notes/SKILL.md', '---\nname: A\ndescription: a\n---\nbody')
    fs.seedFile('ws-rootX', 'skills/team-style/SKILL.md', '---\nname: W\ndescription: w\n---\nbody')
    const listed = await fs.listDir('data-dir', 'skills')
    expect(listed.map((entry) => entry.name)).toEqual(['deploy-notes'])
  })

  it('keeps both roots fully isolated in both directions', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('root-one', 'notes/alpha.txt', 'a')
    fs.seedDir('root-two', 'notes/beta')
    fs.seedSymlink('root-one', 'notes/link', 'alpha.txt')
    expect((await fs.listDir('root-one', 'notes')).map((entry) => entry.name)).toEqual(['alpha.txt', 'link'])
    expect((await fs.listDir('root-two', 'notes')).map((entry) => entry.name)).toEqual(['beta'])
  })

  it('still lists the requested root itself completely', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('only-root', 'skills/state.json', '{}')
    fs.seedFile('only-root', 'skills/gamma/SKILL.md', 'body')
    const listed = await fs.listDir('only-root', 'skills')
    expect(listed.map((entry) => entry.name)).toEqual(['gamma', 'state.json'])
    expect(listed.find((entry) => entry.name === 'gamma')?.kind).toBe('directory')
    expect(listed.find((entry) => entry.name === 'state.json')?.kind).toBe('file')
  })
})
