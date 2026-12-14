import type { Platform } from './types.js'

// Platform contract check (card F0.6): asserts that every method of a Platform
// implementation exists and that every promise-returning method resolves.
// Plain assertions on purpose — usable from tests and from a shell at boot
// without pulling a test runner into the library.

async function assertResolves(name: string, promise: Promise<unknown>): Promise<void> {
  try {
    await promise
  } catch (error) {
    throw new Error(`platform method ${name} did not resolve: ${String(error)}`)
  }
}

function assertMethod(value: unknown, name: string): void {
  if (typeof value !== 'function') {
    throw new Error(`platform method ${name} is missing or not a function`)
  }
}

export async function runPlatformContract(p: Platform): Promise<void> {
  const methods: Array<[string, unknown]> = [
    ['pickFiles', p.pickFiles],
    ['pickDirectory', p.pickDirectory],
    ['pickFilePath', p.pickFilePath],
    ['openExternal', p.openExternal],
    ['revealInFolder', p.revealInFolder],
    ['copyImageToClipboard', p.copyImageToClipboard],
    ['copyText', p.copyText],
    ['notify', p.notify],
    ['windowControls', p.windowControls],
    ['restartBackend', p.restartBackend],
    ['checkForUpdate', p.checkForUpdate],
    ['capabilities', p.capabilities],
  ]
  for (const [name, value] of methods) assertMethod(value, name)

  await assertResolves('pickFiles', p.pickFiles({ multiple: false }))
  await assertResolves('pickDirectory', p.pickDirectory())
  await assertResolves('pickFilePath', p.pickFilePath())
  await assertResolves('openExternal', p.openExternal('https://infinia.invalid/contract-probe'))
  await assertResolves('revealInFolder', p.revealInFolder('/tmp/infinia-contract-probe'))
  await assertResolves('copyImageToClipboard', p.copyImageToClipboard(new Blob([])))
  await assertResolves('copyText', p.copyText('infinia contract probe'))
  await assertResolves('notify', p.notify('infinia contract probe'))
  await assertResolves('restartBackend', p.restartBackend())
  await assertResolves('checkForUpdate', p.checkForUpdate())

  const controls = p.windowControls()
  for (const name of ['minimize', 'maximize', 'close'] as const) {
    assertMethod(controls[name], `windowControls().${name}`)
    await assertResolves(`windowControls().${name}`, controls[name]())
  }

  const capabilities = p.capabilities()
  for (const name of ['desktop', 'systemNotifications', 'updates'] as const) {
    if (typeof capabilities[name] !== 'boolean') {
      throw new Error(`platform capabilities().${name} must be a boolean`)
    }
  }
}
