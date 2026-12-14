import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'

/*
 * The website's small set of primitives (specs/website R10–R16, R18–R21):
 * buttons in the four looks the pages use, a labelled field, the notice bar
 * of the account forms, cards, chips and status tags. Everything is a plain
 * element styled with the semantic tokens — no component library runs on
 * the public site, so the bundle stays small and the CSP simple.
 */

type ButtonVariant = 'primary' | 'neutral' | 'secondary' | 'text' | 'textDanger'

const BUTTON_BASE = 'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-[15px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60'
const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  /** The accent button of the forms (R14): `--accent` over `--text-on-accent`. */
  primary: 'bg-[color:var(--accent)] text-[color:var(--text-on-accent)] hover:bg-[color:var(--accent-line)]',
  /** Cherry's neutral primary (R7): the text colour on the page colour, inverted. */
  neutral: 'bg-[color:var(--text)] text-[color:var(--bg)] hover:bg-[color:var(--border-strong)] hover:text-[color:var(--bg)]',
  /** A bordered button in the page colour. */
  secondary: 'border border-[color:var(--border)] bg-[color:var(--bg)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]',
  /** A label that acts as a button (R15 "查看", R20 "移除"). */
  text: 'text-[color:var(--accent)] hover:text-[color:var(--text)]',
  textDanger: 'text-[color:var(--danger)] hover:text-[color:var(--text)]',
}

/** The size most buttons start from: 40px tall, 12px radius, 16px side padding. */
export const BUTTON_DEFAULT_CLASS = `${BUTTON_BASE} h-10 px-4`

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  /** Disables the button and shows a 16px spinner before the label (R14). */
  busy?: boolean
}

export function Button({ variant = 'primary', busy = false, className = '', disabled, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled === true || busy}
      aria-busy={busy}
      className={`${BUTTON_DEFAULT_CLASS} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {busy && <Spinner />}
      {children}
    </button>
  )
}

/** A 16px ring that turns while a request is in flight. */
export function Spinner({ className = '' }: { className?: string }) {
  return (
    <span aria-hidden className={`inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} />
  )
}

export interface FieldProps {
  id: string
  label: string
  /** The message under the field (R14: 13px, `--danger`). */
  error?: string
  children: ReactNode
}

/** A labelled control with its error line: label 14px / 500, error 6px below the control. */
export function Field({ id, label, error, children }: FieldProps) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-[color:var(--text)]">
        {label}
      </label>
      {children}
      {error !== undefined && error !== '' && (
        <p role="alert" className="mt-1.5 text-[13px] leading-5 text-[color:var(--danger)]">
          {error}
        </p>
      )}
    </div>
  )
}

export const INPUT_CLASS =
  'h-10 w-full rounded-xl border border-[color:var(--border)] bg-[color:var(--bg)] px-3 text-sm text-[color:var(--text)] outline-none transition-colors placeholder:text-[color:var(--text-3)] focus:border-[color:var(--accent)] focus:ring-2 focus:ring-[color:var(--accent-soft)]'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean
}

/** A 40px text input (R14). */
export function Input({ invalid = false, className = '', ...rest }: InputProps) {
  const invalidClass = invalid ? ' border-[color:var(--danger)]' : ''
  return <input className={`${INPUT_CLASS}${invalidClass}`} {...rest} />
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {}

/** A 40px native select in the input's look (R21's category picker). */
export function Select({ className = '', children, ...rest }: SelectProps) {
  return (
    <select className={`${INPUT_CLASS} appearance-none ${className}`} {...rest}>
      {children}
    </select>
  )
}

type NoticeKind = 'error' | 'success' | 'info'

const NOTICE_VARIANTS: Record<NoticeKind, string> = {
  error: 'bg-[color:var(--danger-soft)] text-[color:var(--danger)]',
  success: 'bg-[color:var(--success-soft)] text-[color:var(--success)]',
  info: 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]',
}

export interface NoticeProps {
  kind?: NoticeKind
  children: ReactNode
  /** An action on the right of the bar (the "重试" button of R15). */
  action?: ReactNode
}

/** The form-level notice bar (R14): 10px radius, a soft background, 13px text. */
export function Notice({ kind = 'info', action, children }: NoticeProps) {
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`flex items-center justify-between gap-3 rounded-[10px] px-3 py-2.5 text-[13px] leading-5 ${NOTICE_VARIANTS[kind]}`}>
      <span className="min-w-0">{children}</span>
      {action}
    </div>
  )
}

/** A content card (R14–R16, R20): 16px radius, 1px border, 24px padding unless overridden. */
export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg)] p-6 ${className}`}>{children}</div>
}

export interface PillProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean
}

/** A category chip (R15): 32px tall, a full radius, muted when selected. */
export function Pill({ active = false, className = '', children, ...rest }: PillProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`h-8 shrink-0 rounded-full px-3 text-[13px] font-medium transition-colors ${
        active ? 'bg-[color:var(--bg-muted)] text-[color:var(--text)]' : 'text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]'
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

type TagTone = 'muted' | 'success' | 'danger' | 'accent'

const TAG_TONES: Record<TagTone, string> = {
  muted: 'bg-[color:var(--bg-muted)] text-[color:var(--text-2)]',
  success: 'bg-[color:var(--success-soft)] text-[color:var(--success)]',
  danger: 'bg-[color:var(--danger-soft)] text-[color:var(--danger)]',
  accent: 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]',
}

/** A small status label (R16 "已撤回", R21 草稿 / 在架 / 已停用). */
export function Tag({ tone = 'muted', children }: { tone?: TagTone; children: ReactNode }) {
  return <span className={`inline-flex h-5 items-center rounded-md px-2 text-xs font-medium ${TAG_TONES[tone]}`}>{children}</span>
}

/** The icon base of the feature cards (R9: 48px) and the store cards (R15: 40px). */
export function IconBase({ size, className = '', children }: { size: 40 | 48 | 64; className?: string; children: ReactNode }) {
  const box = { 40: 'h-10 w-10 rounded-xl text-[20px]', 48: 'h-12 w-12 rounded-2xl', 64: 'h-16 w-16 rounded-2xl text-[32px]' }[size]
  return <span className={`flex shrink-0 items-center justify-center leading-none ${box} ${className}`}>{children}</span>
}

/** A grey block that pulses while data loads (R15's skeleton cards). */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-lg bg-[color:var(--bg-muted)] ${className}`} />
}
