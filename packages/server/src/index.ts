export { createApp } from './app.js'
export type { CreateAppOptions } from './app.js'
/** Re-exported so consumers type against Fastify without depending on it. */
export type { FastifyInstance } from 'fastify'
export { addBearerAuth, createBearerAuthHook } from './auth.js'
export { addCors, createCorsOptions, isAllowedOrigin } from './cors.js'
export { InMemoryEventBus } from './bus.js'
export type { Unsubscribe } from './bus.js'
export {
  ApiError,
  installErrorHandler,
  isInternalFailure,
  sendError,
  setInternalErrorSink,
  toErrorResponse,
} from './errors.js'
export type { ApiErrorOptions, ErrorEnvelope, ErrorEnvelopeBody, InternalErrorReport, InternalErrorSink } from './errors.js'
export {
  DEFAULT_HEARTBEAT_MS,
  DEFAULT_MAX_PAUSED_BYTES,
  REPLAY_END_MARKER,
  REPLAY_TRUNCATED_MARKER,
  registerEventRoutes,
  serializeEventFrame,
  serializeHeartbeat,
  serializeReplayEnd,
  serializeReplayTruncated,
} from './sse.js'
export type { EventReplay, EventReplayTruncated, EventRouteOptions, EventSubscribe } from './sse.js'
export { registerRoutes } from './routes.js'
export type { RouteDeps } from './routes.js'
export type { PageQuery, SessionRoutesDeps, TreeQuery } from './routes/helpers.js'
export type { ScheduleRoutesDeps } from './routes/schedules.js'
export type { ToolCatalogRouteDeps } from './routes/tools.js'
export type { WebhookRoutesDeps } from './routes/webhooks.js'
export type { NotificationPage, NotificationRouteDeps } from './routes/notifications.js'
export type { ProviderRoutesDeps } from './routes/providers.js'
export type { UsagePricingSource, UsageRouteDeps } from './routes/usage.js'
export type { ProjectRoutesDeps } from './routes/projects.js'
export type { SettingsRouteDeps } from './routes/settings.js'
export type { DataRouteDeps } from './routes/data.js'
export { registerStaticHosting } from './static.js'

// The cloud host (cards R10.14–R10.16, specs/account, specs/store,
// specs/website): the composition root builds one Fastify instance with
// `createCloudApp` and hands it `registerCloudRoutes`, which registers every
// cloud API route group (auth/account, OAuth, site config, store, publisher).
export { createCloudApp } from './cloud/app.js'
export type { CloudRouteDeps, CreateCloudAppOptions } from './cloud/app.js'
export { registerCloudRoutes } from './cloud/routes/index.js'
export {
  LOOPBACK_TRUSTED_PROXIES,
  PRIVATE_TRUSTED_PROXIES,
  TrustedProxyConfigError,
  parseTrustedProxies,
} from './cloud/trusted-proxies.js'
export type { TrustedProxies } from './cloud/trusted-proxies.js'
