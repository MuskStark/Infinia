import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initI18n } from '../i18n/index.js'
import { AssistantFrameHeader } from '../chat/messages/AssistantMessage.js'
import { StartupBooting, StartupFailure, StartupNoToken } from './StartupScreens.js'

const LOGO = '/infinia-logo.svg'

// This setup does not clean the DOM between tests by itself, so every
// assertion is scoped to the container its own render() returned — a
// document-wide lookup would find the previous test's logo and pass vacuously.
afterEach(cleanup)

beforeAll(async () => {
  await initI18n()
})

/** The logo images inside one rendered container (aria-hidden images are left out of the accessibility tree, so query the DOM by asset path). */
function logosIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll(`img[src="${LOGO}"]`))
}

describe('the app mark', () => {
  it('is on the boot, failure and token-less screens', () => {
    const booting = render(<StartupBooting attempt={1} retryLimit={3} />)
    expect(logosIn(booting.container)).toHaveLength(1)
    expect(logosIn(booting.container)[0]?.getAttribute('data-part')).toBe('startup-logo')
    cleanup()
    const failure = render(<StartupFailure reason="backend-down" retryLimit={3} onRetry={() => {}} />)
    expect(logosIn(failure.container)).toHaveLength(1)
    cleanup()
    const noToken = render(<StartupNoToken />)
    expect(logosIn(noToken.container)).toHaveLength(1)
  })

  it('is the assistant avatar, decorative and not draggable', () => {
    // specs/web R39 moved the avatar into the frame header component
    // (AssistantFrameHeader) — the segment body no longer carries one.
    const { container } = render(<AssistantFrameHeader name="Infinia" />)
    const logo = logosIn(container)
    expect(logo).toHaveLength(1)
    expect(logo[0]?.getAttribute('data-part')).toBe('assistant-avatar')
    expect(logo[0]?.getAttribute('aria-hidden')).toBe('true')
    expect(logo[0]?.getAttribute('alt')).toBe('')
    expect(logo[0]?.getAttribute('draggable')).toBe('false')
  })
})
