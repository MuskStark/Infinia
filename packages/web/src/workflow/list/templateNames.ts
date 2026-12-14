/*
 * Template display copy (specs/web R29): the three shipped templates'
 * titles and descriptions are i18n keys keyed by template id — zh carries
 * the translation, en the server text verbatim. The template catalog is
 * server data, so an unknown id (a template a newer server may ship)
 * falls back to the resource's own name/description and never renders
 * blank.
 */
export type TemplateTextKey =
  | 'app.workflow.templates.item.tpl-summarize-file.name'
  | 'app.workflow.templates.item.tpl-summarize-file.description'
  | 'app.workflow.templates.item.tpl-route-by-mode.name'
  | 'app.workflow.templates.item.tpl-route-by-mode.description'
  | 'app.workflow.templates.item.tpl-fan-in-digest.name'
  | 'app.workflow.templates.item.tpl-fan-in-digest.description'

const KNOWN_TEMPLATE_KEYS: ReadonlySet<string> = new Set([
  'tpl-summarize-file',
  'tpl-route-by-mode',
  'tpl-fan-in-digest',
])

/** The i18n key of a built-in template's title, or null for an unknown id. */
export function templateTitleKey(templateId: string): TemplateTextKey | null {
  if (!KNOWN_TEMPLATE_KEYS.has(templateId)) return null
  return `app.workflow.templates.item.${templateId}.name` as TemplateTextKey
}

/** The i18n key of a built-in template's description, or null when unknown. */
export function templateDescriptionKey(templateId: string): TemplateTextKey | null {
  if (!KNOWN_TEMPLATE_KEYS.has(templateId)) return null
  return `app.workflow.templates.item.${templateId}.description` as TemplateTextKey
}
