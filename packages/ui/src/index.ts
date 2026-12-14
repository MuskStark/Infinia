/*
 * Public surface of @infinia/v2-ui (card F0.2). Three layers:
 *
 * 1. Upstream passthrough — `export *` keeps every @cherrystudio/ui export
 *    reachable under its upstream name (299 runtime names; index.test.ts
 *    pins the count). Nothing upstream is dropped here, so a component
 *    without an alias below stays available.
 *
 * 2. Project naming table — the explicit "upstream name → project name"
 *    list below. A name gets an alias ONLY when the upstream name reads
 *    wrong in Infinia screens: upstream-product vocabulary ("Custom…"),
 *    names that hide their role, or layout shorthands used across our
 *    screens. Unknown or already-clear upstream names deliberately get no
 *    alias — never rename blindly, and never turn this table into a
 *    mass `export *` re-map.
 *
 * 3. Project additions — our own primitives (src/primitives.tsx) with no
 *    upstream counterpart.
 */
export * from '@cherrystudio/ui'

// — Project naming table (upstream name → project name) —
// "Custom" is upstream-product vocabulary; it is a plain tag here.
export { CustomTag as Tag, type CustomTagProps as TagProps } from '@cherrystudio/ui'
// Named after its visual trick instead of its role; Infinia reads it as a divider with a label.
export { DividerWithText as LabeledDivider } from '@cherrystudio/ui'
// Reads like a punctuation symbol; the component is a truncating text wrapper.
export { Ellipsis as TruncateText } from '@cherrystudio/ui'
// Layout shorthands used across v2 screens; "RowFlex/ColFlex" invert the usual stack naming.
export { RowFlex as HStack, ColFlex as VStack, SpaceBetweenRowFlex as SpreadRow } from '@cherrystudio/ui'

// — Infinia additions —
export {
  EffectBadge,
  type EffectKind,
  IconCircle,
  StatusDot,
  type SessionStatusTone,
} from './primitives.js'

// — Provider brand-icon bridge (card C0): preset id → vendored icon, letter fallback —
export { ProviderIcon, type ProviderIconProps } from './provider-icon.js'

// — Promise-style dialog host (F1.4), built on the upstream Dialog primitives —
export {
  type ConfirmDialogOptions,
  type CustomDialogOptions,
  DialogHost,
  DialogProvider,
  type DialogApi,
  type PromptDialogOptions,
  useDialog,
} from './dialog.js'

// — Bottom-right toast host (F1.4); distinct from the upstream toast exports —
export {
  type ToastApi,
  ToastHost,
  type ToastHostLabels,
  type ToastKind,
  type ToastOptions,
  useToast,
} from './toast.js'
