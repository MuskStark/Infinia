// Card F2.4 — chat markdown surface. Wraps the upstream composite
// (`@cherrystudio/ui` composites/markdown, re-exported through @infinia/v2-ui)
// with the Infinia chat behaviour:
//
// - code blocks: upstream copy/download header controls stay (Streamdown's
//   default `controls: true`), plus a per-block wrap toggle the upstream has
//   no equivalent of;
// - Mermaid fences: rendered through the upstream `withMermaid` preset; zoom
//   and pan are the upstream controls (pan-zoom pill + fullscreen, also from
//   the default `controls: true`);
// - images: upstream default renderer (inline-block, alt text, download);
// - links: never navigate in-page. http(s) hrefs have their default action
//   prevented and are opened through `Platform.openExternal`.
//
// Card U21 (specs/web/SPEC.md R151): the appearance page's chat preferences
// (数学公式/代码块 cards) drive this surface live through the chatPrefs store —
// math via the upstream `withMath` preset, the highlight theme pair via the
// upstream `createCodeHighlightPlugin` themes, wrap/collapse defaults and the
// line-number / fancy-block wrapper classes the chat-prefs.css rules key on.
//
// Everything user-visible here goes through the i18n layer. The upstream
// composite's own UI strings (copy tooltip, mermaid download labels, …) stay
// upstream English until @infinia/v2-ui forwards Streamdown `translations`.
import { cloneElement, isValidElement, memo, useId, useMemo, useState } from 'react'
import type { ComponentType, MouseEvent as ReactMouseEvent, ReactElement, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Platform } from '@infinia/v2-client'
import {
  Markdown as UpstreamMarkdown,
  StreamingMarkdown as UpstreamStreamingMarkdown,
  createCodeHighlightPlugin,
  defaultMarkdownPlugins,
  withMath,
  withMermaid,
  type MarkdownProps as UpstreamMarkdownProps,
} from '@infinia/v2-ui'

import { useReducedMotion } from '../messages/useReducedMotion.js'
import { CODE_COLLAPSE_LINES, CODE_THEME_PAIRS, useChatPrefsStore } from '../../state/chatPrefs.js'

export interface MarkdownProps {
  /** Markdown source of one message body (or any chat-rendered string). */
  text: string
  /** Host seam; external links open through it instead of navigating. */
  platform: Platform
  /**
   * True while this text is still arriving: the body renders through the
   * upstream streaming renderer so new words fade in (the typewriter effect,
   * specs/web R152). Settled text keeps the static renderer, byte-identical to
   * before. Off under reduced motion.
   */
  streaming?: boolean | undefined
}

// Derived from the upstream props so this layer never imports streamdown
// directly — the vendored package stays the single owner of that surface.
// The upstream override slots are `ComponentType<Props> | keyof IntrinsicElements`;
// the conditional extracts just the component's own props shape.
type MarkdownComponentOverrides = NonNullable<UpstreamMarkdownProps['components']>
type OverrideProps<T> = T extends ComponentType<infer Props> ? Props : never
type AnchorOverride = NonNullable<MarkdownComponentOverrides['a']>
type AnchorProps = OverrideProps<AnchorOverride>
type PreOverride = NonNullable<MarkdownComponentOverrides['pre']>
type PreProps = OverrideProps<PreOverride>

const EXTERNAL_HREF_PATTERN = /^https?:\/\//i
const MERMAID_FENCE_CLASS = /\blanguage-mermaid\b/

// Applied on the code element the upstream `pre` passthrough marks; the class
// reaches Streamdown's code-block body and styles its descendant `pre`.
const WRAP_ON_CLASS = '[&_pre]:whitespace-pre-wrap [&_pre]:break-words'
const WRAP_OFF_CLASS = '[&_pre]:whitespace-pre'

/** Anchors per the upstream passthrough contract, plus Infinia's props. */
interface FenceCodeElementProps {
  className?: string
  'data-block'?: string
  /** The raw fence source Streamdown hands the code element. */
  children?: unknown
}

function isFenceCodeElement(value: ReactNode): value is ReactElement<FenceCodeElementProps> {
  return isValidElement(value)
}

/**
 * Shared class of the per-block toolbar buttons (card U-D, Cherry
 * CodeBlockView's hover-revealed code toolbar): the floating pill chrome is
 * gone — chat-prefs.css positions `.infinia-code-toolbar-item` into the code
 * block header's right side (next to the upstream copy/download group) and
 * reveals the group on block hover/focus. The wrap/collapse variants only
 * fix the horizontal slot.
 */
const TOOLBAR_ITEM_CLASS =
  'infinia-code-toolbar-item z-10 flex cursor-pointer items-center text-xs ' +
  'text-muted-foreground transition-colors hover:text-foreground'

/** Label + pressed state for one code block's wrap toggle. */
function WrapToggleButton({ wrap, onToggle }: { wrap: boolean; onToggle: () => void }): ReactElement {
  const { t } = useTranslation()
  const label = t('app.chat.markdown.wrap.aria')
  return (
    <button
      type="button"
      aria-pressed={wrap}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={`${TOOLBAR_ITEM_CLASS} infinia-code-toolbar-wrap aria-pressed:text-foreground`}>
      {t('app.chat.markdown.wrap')}
    </button>
  )
}

/** R151 ②: the per-block collapse toggle rendered when 代码块可折叠 is on. */
function CollapseToggleButton({
  collapsed,
  onToggle,
}: {
  collapsed: boolean
  onToggle: () => void
}): ReactElement {
  const { t } = useTranslation()
  const label = collapsed ? t('app.chat.markdown.expand') : t('app.chat.markdown.collapse')
  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={`${TOOLBAR_ITEM_CLASS} infinia-code-toolbar-collapse`}>
      {collapsed ? t('app.chat.markdown.expand') : t('app.chat.markdown.collapse')}
    </button>
  )
}

/**
 * Per-block `pre` override. Upstream's default is a passthrough that marks the
 * single `code` child with `data-block`; that marking must survive untouched
 * (Streamdown dispatches block vs inline code, and Mermaid fences, on it).
 * On top of it this adds the wrap toggle the upstream lacks: the toggle is a
 * pill floating under the upstream copy/download controls, and the active
 * state reaches the code body as `whitespace-pre-wrap` on descendant `pre`.
 * Mermaid fences keep the exact upstream passthrough (no text to wrap).
 *
 * R151 ②: 代码自动换行 seeds the per-block wrap state, and 代码块可折叠 adds a
 * collapse pill for tall blocks (the collapsed class caps the body height via
 * chat-prefs.css). Both read the chatPrefs store, so a settings change lands
 * on the next render without reload.
 */
function CodeBlockPre({ children }: PreProps): ReactNode {
  const prefs = useChatPrefsStore((state) => state.prefs)
  const [wrap, setWrap] = useState(prefs.codeWrappable)
  const [collapsed, setCollapsed] = useState(true)
  if (!isFenceCodeElement(children)) return children
  const fenceClassName = children.props.className ?? ''
  if (MERMAID_FENCE_CLASS.test(fenceClassName)) {
    return cloneElement(children, { 'data-block': 'true' })
  }
  const className = [fenceClassName, wrap ? WRAP_ON_CLASS : WRAP_OFF_CLASS]
    .filter((part) => part.length > 0)
    .join(' ')
  const rawLines =
    typeof children.props.children === 'string' ? children.props.children.split('\n').length : 0
  const collapsible = prefs.codeCollapsible && rawLines > CODE_COLLAPSE_LINES
  return (
    <div
      className={collapsible && collapsed ? 'relative infinia-code-collapsed' : 'relative'}
      data-infinia-code-wrap={wrap ? 'on' : 'off'}
    >
      {cloneElement(children, { 'data-block': 'true', className })}
      {collapsible ? (
        <CollapseToggleButton collapsed={collapsed} onToggle={() => setCollapsed((value) => !value)} />
      ) : null}
      <WrapToggleButton wrap={wrap} onToggle={() => setWrap((value) => !value)} />
    </div>
  )
}

/**
 * Anchor override closing over the host. http(s) links get `target`/`rel` for
 * a real browser context and are handed to the platform instead of navigating;
 * every other (sanitized, in-page) href keeps the browser default.
 */
function createAnchorOverride(platform: Platform): AnchorOverride {
  const openExternal = (href: string): void => {
    void platform.openExternal(href).catch(() => {})
  }
  return function MarkdownAnchor({ href, children, node: _node, ...rest }: AnchorProps): ReactElement {
    const external = href !== undefined && EXTERNAL_HREF_PATTERN.test(href)
    const handleClick = (event: ReactMouseEvent<HTMLAnchorElement>): void => {
      if (!external || event.defaultPrevented) return
      event.preventDefault()
      openExternal(href)
    }
    return (
      <a
        {...rest}
        href={href}
        target={external ? '_blank' : undefined}
        rel={external ? 'noreferrer noopener' : undefined}
        onClick={handleClick}>
        {children}
      </a>
    )
  }
}

function buildComponentOverrides(platform: Platform): MarkdownComponentOverrides {
  return { a: createAnchorOverride(platform), pre: CodeBlockPre }
}

/**
 * Chat markdown renderer (F2.4): one message body of markdown with code,
 * Mermaid, math (R151) and platform-routed links. The plugin set rebuilds
 * when the 数学公式/代码块 preferences change; the wrapper class carries the
 * line-number and fancy-block choices to the chat-prefs.css rules. While the
 * text is still arriving (`streaming`, specs/web R152) the body renders
 * through the upstream streaming renderer so new words fade in.
 */
export const Markdown = memo(function Markdown({
  text,
  platform,
  streaming,
}: MarkdownProps): ReactElement {
  // Stable per-instance id: upstream uses it to prefix heading ids and to
  // memoize blocks; strip the non-identifier characters React's useId emits.
  const rawId = useId()
  const id = useMemo(() => rawId.replace(/[^a-zA-Z0-9-]/g, ''), [rawId])
  // R152: the typewriter animation drops out under reduced motion.
  const reducedMotion = useReducedMotion()
  const mathSingleDollar = useChatPrefsStore((state) => state.prefs.mathSingleDollar)
  const codeStyle = useChatPrefsStore((state) => state.prefs.codeStyle)
  const showLineNumbers = useChatPrefsStore((state) => state.prefs.showLineNumbers)
  const fancyBlock = useChatPrefsStore((state) => state.prefs.fancyBlock)
  const components = useMemo(() => buildComponentOverrides(platform), [platform])
  const plugins = useMemo(
    () => ({
      ...defaultMarkdownPlugins,
      code: createCodeHighlightPlugin({ themes: [...CODE_THEME_PAIRS[codeStyle]] }),
      math: withMath({ singleDollar: mathSingleDollar }),
      mermaid: withMermaid(),
    }),
    [mathSingleDollar, codeStyle],
  )
  const className = [
    'infinia-chat-markdown',
    showLineNumbers ? 'infinia-code-lines-on' : 'infinia-code-lines-off',
    fancyBlock ? 'infinia-fancy-on' : 'infinia-fancy-off',
  ].join(' ')
  // Streaming (R152): the upstream streaming renderer animates the words that
  // are still arriving; the blinking caret stays the hand-written
  // data-part="stream-cursor" span, so Streamdown's own `caret` is NOT set.
  // Reduced motion turns the animation off; the prop is spread in only then
  // because the upstream `animated` is optional without `undefined`
  // (exactOptionalPropertyTypes) — omitting it picks the default animation.
  const animated = reducedMotion ? { animated: false as const } : {}
  if (streaming === true) {
    return (
      <UpstreamStreamingMarkdown
        id={id}
        className={className}
        components={components}
        plugins={plugins}
        {...animated}
      >
        {text}
      </UpstreamStreamingMarkdown>
    )
  }
  return (
    <UpstreamMarkdown id={id} className={className} components={components} plugins={plugins}>
      {text}
    </UpstreamMarkdown>
  )
})

export default Markdown
