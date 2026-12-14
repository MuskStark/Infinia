import { describe, expect, it } from 'vitest'

import { FakeExecPort } from './exec.js'

describe('FakeExecPort', () => {
  it('returns queued results in order and falls back to a clean exit', async () => {
    const exec = new FakeExecPort()
    exec.enqueue({ stdout: 'one', stderr: '', exitCode: 0, timedOut: false, truncated: false })
    exec.enqueue({ stdout: '', stderr: 'boom', exitCode: 2, timedOut: false, truncated: false })
    exec.setFallback({ stdout: '', stderr: '', exitCode: 127, timedOut: false, truncated: false })

    const options = { env: { PATH: '/usr/bin' }, outputLimitBytes: 1024 }
    await expect(exec.run('echo one', options)).resolves.toMatchObject({ stdout: 'one' })
    await expect(exec.run('exit 2', options)).resolves.toMatchObject({ stderr: 'boom' })
    await expect(exec.run('nothing queued', options)).resolves.toMatchObject({ exitCode: 127 })

    expect(exec.calls.map((call) => call.command)).toEqual([
      'echo one',
      'exit 2',
      'nothing queued',
    ])
    expect(exec.calls[0]?.options.env).toEqual({ PATH: '/usr/bin' })
  })

  it('records timeout-shaped results the test programs', async () => {
    const exec = new FakeExecPort()
    exec.enqueue({ stdout: '', stderr: 'killed', exitCode: 137, timedOut: true, truncated: false })
    const controller = new AbortController()
    const result = await exec.run('sleep forever', {
      env: {},
      outputLimitBytes: 10,
      signal: controller.signal,
    })
    expect(result.timedOut).toBe(true)
    expect(exec.calls[0]?.options.signal).toBe(controller.signal)
  })
})
