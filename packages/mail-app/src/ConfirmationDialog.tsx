import { useState, type ReactNode } from 'react'
import { confLabel, format, modeLabel } from './i18n.js'
import type { Dictionary } from './i18n/zh.js'
import type { PreparedSend } from './types.js'
import { Dialog } from './ui/Dialog.js'
import { ChevronDown, ChevronRight } from './ui/Icons.js'
import { formatDateTime, groupRecipientCount, summaryGroups } from './util.js'

interface ConfirmationDialogProps {
  prepared: PreparedSend
  dict: Dictionary
  closeLabel: string
  busy: boolean
  onReject(): void
  onConfirm(): void
}

/** The summary row label: conf.<label> through the dictionary; `mode` values render via
 * conf.mode_<UPPER>. An unknown label falls back to the raw key (the old dialog's rule). */
function rowLabel(dict: Dictionary, label: string): string {
  return confLabel(dict, label)
}

function rowValue(dict: Dictionary, row: { label: string; value: string }): ReactNode {
  if (row.value === '') return <span className="ml-mut">{dict['common.none']}</span>
  if (row.label === 'mode') return modeLabel(dict, row.value)
  return row.value
}

/** The confirmation dialog of the PENDING send (R34): meta rows `label: value`, per-message
 * groups collapsed under `<group> · N 位收件人`, empty values 「无」, the expiry line, and
 * Reject / Confirm send. */
export function ConfirmationDialog({ prepared, dict, closeLabel, busy, onReject, onConfirm }: ConfirmationDialogProps): ReactNode {
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const meta = prepared.summary.filter(row => row.group === null)
  const groups = summaryGroups(prepared.summary)

  function groupTitle(group: string, rows: { label: string; value: string }[]): ReactNode {
    const messageMatch = /^Message (\d+)$/.exec(group)
    const name = messageMatch !== null ? format(dict['confirmation.messageN'], { n: messageMatch[1] ?? '' }) : group
    const count = groupRecipientCount(rows)
    return count === 0 ? name : `${name} · ${format(dict['confirmation.recipients'], { count })}`
  }

  return (
    <Dialog
      title={dict['confirmation.title']}
      closeLabel={closeLabel}
      onClose={onReject}
      actions={
        <>
          <button type="button" className="ml-btn" disabled={busy} onClick={onReject}>
            {dict['confirmation.reject']}
          </button>
          <button type="button" className="ml-btn ml-btn-primary" disabled={busy} onClick={onConfirm}>
            {busy ? dict['common.loading'] : dict['confirmation.approve']}
          </button>
        </>
      }
    >
      <dl className="ml-dl">
        {meta.map(row => (
          <div key={`meta-${row.label}`} className="ml-dl-row">
            <dt>{rowLabel(dict, row.label)}</dt>
            <dd>{rowValue(dict, row)}</dd>
          </div>
        ))}
        <div className="ml-dl-row">
          <dt>{dict['confirmation.summary']}</dt>
          <dd>{format(dict['compose.separateMessages'], { count: prepared.messageCount })}</dd>
        </div>
      </dl>
      {groups.length > 0 && <p className="ml-label">{dict['confirmation.messages']}</p>}
      <div>
        {groups.map(({ group, rows }) => {
          const open = openGroup === group
          return (
            <div key={group} className="ml-group">
              <button
                type="button"
                className="ml-taskhead"
                aria-expanded={open}
                onClick={() => setOpenGroup(open ? null : group)}
              >
                {open ? <ChevronDown /> : <ChevronRight />}
                <span className="ml-grow">{groupTitle(group, rows)}</span>
              </button>
              {open && (
                <dl className="ml-dl ml-detail">
                  {rows.map(row => (
                    <div key={`${group}-${row.label}`} className="ml-dl-row">
                      <dt>{rowLabel(dict, row.label)}</dt>
                      <dd>{rowValue(dict, row)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          )
        })}
      </div>
      <p className="ml-hint">{format(dict['confirmation.expires'], { time: formatDateTime(prepared.expiresAt) })}</p>
    </Dialog>
  )
}
