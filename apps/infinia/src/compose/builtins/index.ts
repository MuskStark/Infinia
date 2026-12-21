import { excelBuiltin } from './excel.js'
import { learningBuiltin } from './learning.js'
import { mailBuiltin } from './mail.js'
import { qrsyncBuiltin } from './qrsync.js'
import type { BuiltinContext, BuiltinEntry } from './types.js'

/**
 * The table of built-in MCP servers (specs/mcp R31). One function per
 * server, one entry each; the composition root registers every definition
 * and hands the declaration rows to the directory service. Adding a built-in
 * App is a new `builtins/<name>.ts` plus one line here.
 */
export function builtinEntries(context: BuiltinContext): BuiltinEntry[] {
  return [excelBuiltin(context), mailBuiltin(context), qrsyncBuiltin(context), learningBuiltin(context)]
}

export type { BuiltinContext, BuiltinEntry } from './types.js'
