/*
 * Localised copy of the builtin tools (builder rebuild, 2026-12-16): the
 * catalog carries English developer strings from the engine; the builder
 * shows a display name and a description in the UI language for the tools
 * it documents, and leaves every other tool as the engine describes it.
 *
 * Keys live in the shell segment: `app.workflow.builder.tool.<tool>.title`
 * / `.description`, and per parameter `.param.<param>.title` / `.description`.
 * A tool name / parameter name that is not a key-safe identifier has its
 * other characters folded to `_`.
 */
import type { CatalogTool } from './contracts.js'

const COPY_PREFIX = 'app.workflow.builder.tool.'

/** `mcp__excel__split` → `mcp__excel__split`; `search-web` → `search_web`. */
export function copyKeyPart(name: string): string {
  return name.replace(/[^A-Za-z0-9]/g, '_')
}

export function toolTitleKey(toolName: string): string {
  return `${COPY_PREFIX}${copyKeyPart(toolName)}.title`
}

export function toolDescriptionKey(toolName: string): string {
  return `${COPY_PREFIX}${copyKeyPart(toolName)}.description`
}

export function paramTitleKey(toolName: string, param: string): string {
  return `${COPY_PREFIX}${copyKeyPart(toolName)}.param.${copyKeyPart(param)}.title`
}

export function paramDescriptionKey(toolName: string, param: string): string {
  return `${COPY_PREFIX}${copyKeyPart(toolName)}.param.${copyKeyPart(param)}.description`
}

export interface CopyResolver {
  /** The translated text, or the key itself when there is none. */
  t(key: string): string
  /** Whether the UI language carries the key. */
  exists(key: string): boolean
}

/**
 * The catalog with localised titles, descriptions and parameter copy
 * wherever the UI language documents them; undocumented tools pass through
 * unchanged (new objects, the input is not mutated).
 */
export function localizeCatalog(catalog: readonly CatalogTool[], copy: CopyResolver): CatalogTool[] {
  return catalog.map((tool) => {
    const hasTitle = copy.exists(toolTitleKey(tool.name))
    const hasDescription = copy.exists(toolDescriptionKey(tool.name))
    let schema = tool.schema
    if (schema !== null) {
      const properties = schema.properties
      if (typeof properties === 'object' && properties !== null && !Array.isArray(properties)) {
        const next: Record<string, unknown> = {}
        let changed = false
        for (const [param, raw] of Object.entries(properties as Record<string, unknown>)) {
          const property = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
          const titleKey = paramTitleKey(tool.name, param)
          const descriptionKey = paramDescriptionKey(tool.name, param)
          const title = copy.exists(titleKey) ? copy.t(titleKey) : undefined
          const description = copy.exists(descriptionKey) ? copy.t(descriptionKey) : undefined
          if (title !== undefined || description !== undefined) {
            changed = true
            next[param] = {
              ...property,
              ...(title !== undefined ? { title } : {}),
              ...(description !== undefined ? { description } : {}),
            }
          } else {
            next[param] = raw
          }
        }
        if (changed) schema = { ...schema, properties: next }
      }
    }
    return {
      ...tool,
      ...(hasTitle ? { title: copy.t(toolTitleKey(tool.name)) } : {}),
      description: hasDescription ? copy.t(toolDescriptionKey(tool.name)) : tool.description,
      schema,
    }
  })
}
