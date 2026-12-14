/**
 * Hooks domain (specs/hooks/SPEC.md, cards C16 + C28): the port type (the
 * I/O boundary), matcher resolution and the pure decision aggregation, the
 * tool-pipeline steps and the turn-level (`UserPromptSubmit`/`Stop`),
 * session (`SessionStart`) and permission (`PermissionRequest`) event steps.
 * The process adapter lives in `@infinia/v2-adapters`; the
 * `<dataDir>/hooks.json` loader lives at the composition root.
 */
export * from './aggregate.js'
export * from './port.js'
export * from './tool-steps.js'
export * from './turn-hooks.js'
export * from './session-start.js'
export * from './permission-hook.js'
