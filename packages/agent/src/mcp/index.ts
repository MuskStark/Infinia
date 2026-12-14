// MCP client domain (S-07, card R2.4): projection, server directory service.
export { McpServiceError } from './types.js'
export type {
  McpCallOptions,
  McpCallOwner,
  McpConnectionConfig,
  McpErrorCode,
  McpRuntimePort,
  McpToolAnnotations,
  McpToolListing,
  McpToolUi,
  McpConnectOptions,
} from './types.js'
export {
  MCP_PROJECTION_PREFIX,
  MCP_TIMEOUT_HINT_MAX_MS,
  MCP_TIMEOUT_HINT_MIN_MS,
  SANITIZED_MAX_LENGTH,
  capabilityForTool,
  describeTool,
  isAppCallable,
  isAppOnly,
  projectMcpTools,
  sanitizeToolName,
  timeoutHintMs,
  uiBindingOf,
  uiOf,
} from './projection.js'
export type { DescribedMcpTool, McpToolUiBinding, ProjectedTool } from './projection.js'
export { McpServerService } from './service.js'
export type { McpMutationResult, McpPageQuery, McpServerServiceOptions } from './service.js'
export {
  DEFAULT_MCP_PAGE_LIMIT,
  MAX_MCP_PAGE_LIMIT,
  MCP_SERVER_ITEM_PREFIX,
  MCP_SERVER_SEQ_KEY,
  StoredMcpServerSchema,
  TOOLS_CONNECT_TIMEOUT_MS,
} from './service.js'
export type { StoredMcpServer } from './service.js'
// 〔2026-12-10 修订〕(card R6.4): App forwarding (R28), builtin records (R31),
// the App resource read (R29) and their shared route helpers.
export { McpToolCaller, resultToCallResult, APP_APPROVAL_TTL_MS } from './service-call.js'
export type { McpToolCallOptions, McpToolCallOutcome, McpToolCallerDeps } from './service-call.js'
export { BuiltinServers, builtinEnabledKey, MCP_BUILTIN_ENABLED_PREFIX } from './service-builtin.js'
export type { McpBuiltinDefinition } from './service-builtin.js'
export { MCP_APP_MIME, MCP_RESOURCE_MAX_BYTES } from './service-runtime.js'
// sampling 与 elicitation (S-07 R13–R17, card R2.5): the server-request
// handlers and the shallow elicitation form validation.
export {
  DEFAULT_SAMPLING_BUDGET_PER_HOUR,
  DEFAULT_SAMPLING_MAX_TOKENS,
  McpSamplingService,
  SAMPLING_INVALID_PARAMS_CODE,
  SAMPLING_RPC_ERROR_CODE,
  SAMPLING_WINDOW_MS,
} from './sampling.js'
export type {
  McpCallbackContext,
  McpCallbackError,
  ResolveChat,
  SamplingOutcome,
  SamplingResult,
} from './sampling.js'
export {
  DEFAULT_ELICITATION_RPC_CODE,
  McpElicitationService,
  validateFormContent,
} from './elicitation.js'
export type { ElicitationAction, ElicitationOutcome } from './elicitation.js'
