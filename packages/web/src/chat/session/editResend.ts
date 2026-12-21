// Edit-and-resend (F2.13 遗留, S-15 E26/E27 + R31): the route is wrapped by
// the client SDK (`api.sessions.editAndResend`, 收尾卡 item 4) — bearer auth,
// the error envelope and the Turn schema live there now. The web layer keeps
// only the pre-request guard: an empty text is rejected locally (R31)
// without a request, matching the route's 400 INVALID_PARAMS contract.
//
// R166 (specs/web, card W-G): the body widens to `{text, attachments?}` —
// the editor's chip list rides the resend. An EMPTY list omits the key so
// the wire body of a plain text edit stays byte-identical to `{text}`.
import { ApiError, type Api } from '@infinia/v2-client'
import type { Turn } from '@infinia/v2-protocol'

/** Rewinds the session to `turnId` and resends with the edited text + attachments. */
export async function editAndResend(
  api: Api,
  sessionId: string,
  turnId: string,
  text: string,
  attachments: readonly string[] = [],
): Promise<Turn> {
  if (text.trim() === '') {
    throw new ApiError({ status: 0, code: 'INVALID_PARAMS', message: 'text must be a non-empty string (R31)' })
  }
  return api.sessions.editAndResend(sessionId, turnId, {
    text,
    ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
  })
}
