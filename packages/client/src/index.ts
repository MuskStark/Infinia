// @infinia/v2-client public surface. F0.6 adds the Platform seam (frontend
// plan §2.4); F0.4 adds the event stream (§2.3); API/session land with F0.3/F0.5.
export { createApi } from './api/index.js'
export type { Api, CreateApiOptions } from './api/index.js'
export { ApiError } from './api/errors.js'
export type { ApiErrorFields } from './api/errors.js'
export type { PageParams, RequestOptions } from './api/http.js'
export type {
  ListSessionsParams,
} from './api/sessions.js'
export type { ListTreeParams, FilePathParams, GetWorkspaceParams } from './api/workspace.js'
export type { ListSkillsParams } from './api/skills.js'
export type { ListNotificationsParams, ListLogsParams, GetUsageParams } from './api/system.js'
export {
  DEFAULT_STALL_TIMEOUT_MS,
  EventLog,
  REPLAY_END_COMMENT,
  connectEvents,
  connectWithRetry,
  parseSseStream,
} from './events/index.js'
export type {
  ConnectEventsOptions,
  ConnectionState,
  ParseSseOptions,
  ReconnectHooks,
  SseMessage,
} from './events/index.js'
export { createBrowserPlatform } from './platform/browser.js'
export { runPlatformContract } from './platform/contract.js'
export { getPlatform, resetPlatform, setPlatform } from './platform/registry.js'
export type {
  PickFilesOptions,
  Platform,
  PlatformCapabilities,
  UpdateCheckResult,
  WindowControls,
} from './platform/types.js'
export * from './session/index.js'
