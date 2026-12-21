/*
 * Field descriptors of the inspector (card E3): one InputField per configurable
 * input, built either from the tool catalog's JSON Schema (properties,
 * required, type, enum, description, bounds) or from the builtin kinds
 * (llm, condition). Builtins carry `app.*` keys as title/description —
 * `isLocalizedText` tells the renderer to translate them; tool fields carry
 * human text (titleCase of the parameter name, the schema description).
 */
import type { WorkflowGraphNode } from '@infinia/v2-protocol'

import type { CatalogTool, InputField } from '../contracts.js'
import { requiredParams } from '../model.js'

import { typeOfSchema, type FieldType } from './fieldTypes.js'

const FIELD_KEY = 'app.workflow.builder.inspector.field'
const FIELD_DESC_KEY = 'app.workflow.builder.inspector.fieldDesc'

/** True when the text is an i18n key the renderer must translate. */
export function isLocalizedText(text: string): boolean {
  return text.startsWith('app.')
}

/** Humanises a parameter name: `file_path` / `filePath` → 「File path」. */
export function titleCase(name: string): string {
  const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  const words = spaced.split(/[\s_-]+/).filter((word) => word !== '')
  if (words.length === 0) return name
  return words
    .map((word, at) => (at === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word.toLowerCase()))
    .join(' ')
}

/** One InputField from a JSON-Schema property (card E3 implementation note). */
export function inputFieldOf(name: string, schema: Record<string, unknown>, required: boolean): InputField {
  const field: { -readonly [K in keyof InputField]: InputField[K] } = {
    name,
    // The catalog carries localised copy for the documented builtin tools.
    title: typeof schema.title === 'string' && isLocalizedText(schema.title) ? schema.title : titleCase(name),
    description:
      typeof schema.description === 'string' && isLocalizedText(schema.description)
        ? schema.description
        : typeof schema.description === 'string'
          ? schema.description
          : '',
    required,
    type: typeOfSchema(schema),
    advanced: false,
  }
  if (field.type === 'choice') {
    const enumeration = schema.enum
    if (Array.isArray(enumeration)) {
      field.enum = enumeration
        .filter((value): value is string => typeof value === 'string')
        .map((value) => ({ value, label: value }))
    }
  }
  if (typeof schema.minimum === 'number') field.min = schema.minimum
  if (typeof schema.maximum === 'number') field.max = schema.maximum
  return field
}

/** The schema's properties as `[name, propertySchema]` pairs, in declaration order. */
function schemaProperties(schema: Record<string, unknown> | null): [string, Record<string, unknown>][] {
  if (schema === null) return []
  const properties = schema.properties
  if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) return []
  return Object.entries(properties).filter((entry): entry is [string, Record<string, unknown>] => {
    return typeof entry[1] === 'object' && entry[1] !== null && !Array.isArray(entry[1])
  })
}

function toolFieldsOf(toolName: string, catalog: readonly CatalogTool[]): InputField[] {
  const entry = catalog.find((candidate) => candidate.name === toolName)
  if (entry === undefined || entry.schema === null) return []
  // A listed property with a default is not required from the user (`requiredParams`).
  const requiredNames = requiredParams(entry.schema)
  return schemaProperties(entry.schema).map(([name, property]) => inputFieldOf(name, property, requiredNames.includes(name)))
}

function builtinField(
  name: 'prompt' | 'system' | 'temperature' | 'responseSchema' | 'left' | 'right',
  over: Partial<InputField>,
): InputField {
  return {
    name,
    title: `${FIELD_KEY}.${name}`,
    description: `${FIELD_DESC_KEY}.${name}`,
    required: false,
    type: 'string',
    advanced: false,
    ...over,
  }
}

/** The input fields of a node, main ones first, advanced ones last. */
export function fieldsOfNode(node: WorkflowGraphNode, catalog: readonly CatalogTool[]): InputField[] {
  switch (node.type) {
    case 'tool':
      return toolFieldsOf(node.tool, catalog)
    case 'llm':
      return [
        builtinField('prompt', { required: true, type: 'text' }),
        builtinField('system', { type: 'text', advanced: true }),
        builtinField('temperature', { type: 'number', min: 0, max: 2, advanced: true }),
        builtinField('responseSchema', { type: 'object', advanced: true }),
      ]
    case 'condition':
      return [builtinField('left', { required: true, type: 'any' }), builtinField('right', { type: 'any' })]
    case 'start':
    case 'note':
      return []
  }
}

/** One declared output field downstream nodes can reference. */
export interface OutputField {
  readonly name: string
  readonly type: FieldType
  readonly description: string
}

/**
 * The output fields of a node: an AI generation node declares `text` plus
 * `data` when it carries a response schema; a tool declares its catalog
 * output schema when the catalog carries one (the contracts' CatalogTool has
 * no `outputSchema` slot yet — read defensively so it lights up once it
 * lands); other kinds declare nothing.
 */
export function outputFieldsOf(node: WorkflowGraphNode, catalog: readonly CatalogTool[]): OutputField[] {
  if (node.type === 'llm') {
    const fields: OutputField[] = [{ name: 'text', type: 'string', description: '' }]
    if (node.responseSchema !== undefined) fields.push({ name: 'data', type: 'object', description: '' })
    return fields
  }
  if (node.type === 'tool') {
    const entry = catalog.find((candidate) => candidate.name === node.tool)
    if (entry === undefined) return []
    const raw = (entry as { outputSchema?: unknown }).outputSchema
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return []
    return schemaProperties(raw as Record<string, unknown>).map(([name, property]) => ({
      name,
      type: typeOfSchema(property),
      description: typeof property.description === 'string' ? property.description : '',
    }))
  }
  return []
}

/** Does the field accept `{{…}}` templates (drives the three-state source bar)? */
export function templateCapable(node: WorkflowGraphNode, field: InputField): boolean {
  if (node.type === 'tool') return true
  if (node.type === 'llm') return field.name === 'prompt' || field.name === 'system'
  if (node.type === 'condition') return field.name === 'left' || field.name === 'right'
  return false
}
