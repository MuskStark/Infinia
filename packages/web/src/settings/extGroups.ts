/*
 * Feature-owned settings groups (specs/settings R36, card 灰色设置〔2026-12-13 补〕):
 * the general/notifications cards save through `ext.*` groups, which PATCH
 * replaces WHOLE (no deep merge). The hooks in queries.ts hand the caller the
 * group merged over its defaults; the caller applies its field change onto
 * that merged object and PATCHes it back whole, so sibling fields survive.
 * A failed save throws — the caller toasts and keeps the local choice (the
 * same discipline as patchClientKeys, S-14 R4).
 */
import type { Api } from '@infinia/v2-client'
import type { UpdateSettingsBody } from '@infinia/v2-protocol'

/**
 * Replaces the whole feature-owned group `name` with `group`. The typed
 * client body only knows the named groups; the server (R36) accepts any
 * object-valued top-level key, hence the one structural cast.
 */
export async function patchExtensionGroup(
  api: Api,
  name: string,
  group: Record<string, unknown>,
): Promise<void> {
  const body = { [name]: group } as Partial<UpdateSettingsBody>
  await api.settings.updateSettings(body as UpdateSettingsBody)
}
