/*
 * The builder's type vocabulary (contracts.ts points here): a JSON-Schema
 * property maps to one builder type; every type renders a chip with its
 * identity colour (TYPE_COLORS in ../model.ts) and its localized label
 * (`app.workflow.builder.type.<TYPE_NAMES[type]>`).
 */
import { TYPE_COLORS } from '../model.js'

/** Every builder type: the nine start-field types plus `any` for undeclared values. */
export const FIELD_TYPES = [
  'string',
  'text',
  'number',
  'boolean',
  'choice',
  'file',
  'directory',
  'object',
  'array',
  'any',
] as const

export type FieldType = (typeof FIELD_TYPES)[number]

/** TYPE_NAMES: builder type → i18n key suffix of its display name. */
export const TYPE_NAMES: Readonly<Record<FieldType, string>> = {
  string: 'string',
  text: 'text',
  number: 'number',
  boolean: 'boolean',
  choice: 'choice',
  file: 'file',
  directory: 'directory',
  object: 'object',
  array: 'array',
  any: 'any',
}

/** The builder type of one JSON-Schema property schema (unknown shape → any). */
export function typeOfSchema(schema: Record<string, unknown>): FieldType {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return 'choice'
  switch (schema.type) {
    case 'string':
      return 'string'
    case 'integer':
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'object':
      return 'object'
    case 'array':
      return 'array'
    default:
      return 'any'
  }
}

/** The chip colour of a type; unknown names draw in the `any` grey. */
export function typeColorOf(type: string): string {
  if (type === 'choice' || type === 'text') return TYPE_COLORS.string
  const colors: Readonly<Record<string, string>> = TYPE_COLORS
  return colors[type] ?? TYPE_COLORS.any
}
