/*
 * Shared types for the F6.2 first-run wizard. The wizard's one piece of
 * mutable truth lives in SetupPage and flows down as props: which provider
 * the user settled on (an existing one picked from the list, or one created
 * from the form — kept apart so the test button knows whether to PATCH form
 * edits back before testing), the form itself, the chosen model and sandbox.
 */
import type { Provider, ProviderType, SandboxLevel } from '@infinia/v2-protocol'

/** The step-1 form: one of the three protocol provider types + credentials. */
export interface ProviderForm {
  providerType: ProviderType
  name: string
  baseUrl: string
  apiKey: string
}

export const EMPTY_PROVIDER_FORM: ProviderForm = {
  providerType: 'openai-compatible',
  name: '',
  baseUrl: '',
  apiKey: '',
}

/** Where the settled provider came from — drives the test button's sync. */
export type ProviderSource = 'existing' | 'created'

export interface SettledProvider {
  provider: Provider
  source: ProviderSource
}

/** The wizard-wide draft: what 「开始使用」 ultimately persists. */
export interface SetupDraft {
  settled: SettledProvider | null
  form: ProviderForm
  modelId: string | null
  sandbox: SandboxLevel
}

/** POST /providers body from the form, minus the empty optional fields. */
export function createBodyFromForm(form: ProviderForm): {
  providerType: ProviderType
  name: string
  baseUrl?: string
  apiKey?: string
} {
  return {
    providerType: form.providerType,
    name: form.name,
    ...(form.baseUrl !== '' ? { baseUrl: form.baseUrl } : {}),
    ...(form.apiKey !== '' ? { apiKey: form.apiKey } : {}),
  }
}

/** PATCH /providers/:id body carrying only the fields the form filled. */
export function updateBodyFromForm(form: ProviderForm): { name?: string; baseUrl?: string; apiKey?: string } {
  return {
    name: form.name,
    ...(form.baseUrl !== '' ? { baseUrl: form.baseUrl } : {}),
    ...(form.apiKey !== '' ? { apiKey: form.apiKey } : {}),
  }
}

/** The user-visible failure reason: the error's own message. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
