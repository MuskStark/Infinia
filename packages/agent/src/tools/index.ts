/**
 * Tool domain (plan §3.5, spec S-02, card R1.7): registry, catalog snapshot,
 * stream-call assembly, output trimming conventions and the runner pipeline.
 * Concrete built-in tools arrive with R1.9/R1.10 and live in their own files.
 */
export * from './assemble.js'
export * from './computer/index.js'
export * from './registry.js'
export * from './result.js'
export * from './runner.js'
export * from './sandbox-ports.js'
export * from './snapshots.js'
export * from './types.js'
export * from './workspace-snapshot.js'
