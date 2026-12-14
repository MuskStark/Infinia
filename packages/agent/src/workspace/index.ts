/**
 * Workspace domain (S-15 R16–R18, card 核心补全 item 4; snapshot policy
 * R32–R35, card 工作区快照): the bound-root service, the revert types and
 * their error type. The HTTP routes live in `packages/server`; this module
 * holds the behaviour they call.
 */
export * from './errors.js'
export * from './revert.js'
export * from './service.js'
