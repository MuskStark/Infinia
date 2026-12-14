import type { SessionLogService } from '@infinia/v2-agent'
import type { Event, StorePort } from '@infinia/v2-protocol'

/**
 * R28 conflict probe (moved out of `compose/routes.ts` to keep that file
 * under the size cap): whether any session log still references the upload
 * in a `turn.started` input. The reference lives in the logs, not the KV
 * half, so the probe replays every session's frames.
 */
export function createUploadReferenceProbe(
  logs: SessionLogService,
  store: StorePort,
): (uploadId: string) => Promise<boolean> {
  return async (uploadId) => {
    for (const sessionId of await store.listSessions()) {
      let frames: Event[]
      try {
        frames = await logs.replay(sessionId, 0)
      } catch {
        continue // Deleted or corrupt log: it cannot gain references anymore.
      }
      for (const frame of frames) {
        if (frame.type !== 'turn.started') continue
        const attachments = frame.payload.input?.attachments
        if (attachments === undefined) continue
        for (const attachment of attachments) {
          const id = typeof attachment === 'string' ? attachment : attachment.id
          if (id === uploadId) return true
        }
      }
    }
    return false
  }
}
