import { useEffect, useState, type ReactNode } from 'react'
import type { BridgeClient } from '../bridge/client.js'
import { useMailBridge } from '../bridge/react.js'
import { actionable } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { asContact, asTag, type Contact, type Tag } from '../types.js'
import { Checkbox } from '../ui/Checkbox.js'
import { Dialog } from '../ui/Dialog.js'
import { Search, Trash } from '../ui/Icons.js'
import { MultiSelect } from '../ui/MultiSelect.js'
import { ImportDialog } from './ImportDialog.js'

export interface ContactsTabProps {
  dict: Dictionary
  closeLabel: string
}

interface ContactForm {
  id: string | null
  email: string
  nickname: string
  notes: string
  tagIds: string[]
}

function emptyForm(): ContactForm {
  return { id: null, email: '', nickname: '', notes: '', tagIds: [] }
}

/** The contacts tab (R37): searchable/filterable contact list with multi-select and bulk
 * tag assignment on the left; the contact form and the tag manager on the right; import
 * dialog with template download. */
export function ContactsTab({ dict, closeLabel }: ContactsTabProps): ReactNode {
  const bridge: BridgeClient = useMailBridge()
  const [query, setQuery] = useState('')
  const [filterTagIds, setFilterTagIds] = useState<string[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [form, setForm] = useState<ContactForm>(emptyForm)
  const [tagFilter, setTagFilter] = useState('')
  const [newTag, setNewTag] = useState('')
  const [assignTagIds, setAssignTagIds] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [deleting, setDeleting] = useState<{ kind: 'contact' | 'tag'; id: string } | null>(null)

  useEffect(() => {
    void reloadContacts()
  }, [bridge, query, filterTagIds])

  useEffect(() => {
    bridge
      .tagsList()
      .then(answer => {
        if (!answer.ok) {
          setError(actionable(dict, answer, dict['contacts.loadAction']))
          return
        }
        const list = Array.isArray(answer.data['tags']) ? answer.data['tags'] : []
        setTags(list.filter(v => typeof v === 'object' && v !== null).map(asTag))
      })
      .catch(() => {})
  }, [bridge, dict])

  async function reloadContacts(): Promise<void> {
    const params: Parameters<BridgeClient['contactsQuery']>[0] = { limit: 100 }
    if (query !== '') params['query'] = query
    if (filterTagIds.length > 0) params['tagIds'] = filterTagIds
    const answer = await bridge.contactsQuery(params)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['contacts.loadAction']))
      return
    }
    const list = Array.isArray(answer.data['contacts']) ? answer.data['contacts'] : []
    setContacts(list.filter(v => typeof v === 'object' && v !== null).map(asContact))
    setSelected([])
  }

  async function saveContact(): Promise<void> {
    setError(null)
    const params: Parameters<BridgeClient['contactSave']>[0] = { email: form.email.trim().toLowerCase(), tagIds: form.tagIds }
    if (form.nickname !== '') params['nickname'] = form.nickname
    if (form.notes !== '') params['notes'] = form.notes
    if (form.id !== null) params['id'] = form.id
    const answer = await bridge.contactSave(params)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['contacts.saveAction']))
      return
    }
    setForm({ ...form, id: String(answer.data['id'] ?? form.id ?? '') })
    await reloadContacts()
  }

  function editContact(contact: Contact): void {
    setError(null)
    setForm({ id: contact.id, email: contact.email, nickname: contact.nickname, notes: contact.notes, tagIds: contact.tagIds })
  }

  async function deleteConfirmed(): Promise<void> {
    const target = deleting
    if (target === null) return
    const answer = target.kind === 'contact' ? await bridge.contactDelete(target.id) : await bridge.tagDelete(target.id)
    setDeleting(null)
    if (!answer.ok) {
      setError(actionable(dict, answer, target.kind === 'contact' ? dict['contacts.deleteAction'] : dict['contacts.tagDeleteAction']))
      return
    }
    if (target.kind === 'contact' && form.id === target.id) setForm(emptyForm())
    await Promise.all([reloadContacts(), refreshTags()])
  }

  async function refreshTags(): Promise<void> {
    const answer = await bridge.tagsList()
    if (answer.ok) {
      const list = Array.isArray(answer.data['tags']) ? answer.data['tags'] : []
      setTags(list.filter(v => typeof v === 'object' && v !== null).map(asTag))
    }
  }

  async function addTag(): Promise<void> {
    if (newTag.trim() === '') return
    setError(null)
    const answer = await bridge.tagSave({ name: newTag.trim() })
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['contacts.tagSaveAction']))
      return
    }
    setNewTag('')
    await refreshTags()
  }

  async function assignTags(): Promise<void> {
    if (selected.length === 0 || assignTagIds.length === 0) return
    setError(null)
    const answer = await bridge.tagsAssign(selected, assignTagIds)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['contacts.assignAction']))
      return
    }
    setAssignTagIds([])
    await reloadContacts()
  }

  function tagNames(tagIds: string[]): string[] {
    return tagIds.map(id => tags.find(tag => tag.id === id)?.name ?? id).filter(name => name !== '')
  }

  const visibleTags = tags.filter(tag => tagFilter === '' || tag.name.toLowerCase().includes(tagFilter.toLowerCase()))

  return (
    <div className="ml-split">
      <div>
        <div className="ml-row">
          <input
            type="text"
            className="ml-input"
            aria-label={dict['common.search']}
            placeholder={dict['common.search']}
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') void reloadContacts()
            }}
          />
          <button type="button" className="ml-btn ml-btn-sm" aria-label={dict['common.search']} onClick={() => void reloadContacts()}>
            <Search />
          </button>
        </div>
        <span className="ml-label">{dict['contacts.filterTag']}</span>
        <MultiSelect label={dict['contacts.filterTag']} values={filterTagIds} options={tags.map(tag => ({ value: tag.id, label: tag.name }))} onChange={setFilterTagIds} />

        <div className="ml-list">
          {contacts.length === 0 ? <p className="ml-empty">{dict['records.emptyTasks']}</p> : null}
          {contacts.map(contact => {
            const names = tagNames(contact.tagIds)
            return (
              <div key={contact.id} className="ml-contact-row">
                <Checkbox
                  label={contact.email}
                  checked={selected.includes(contact.id)}
                  onChange={checked => setSelected(checked ? [...selected, contact.id] : selected.filter(id => id !== contact.id))}
                />
                <span className="ml-avatar">{(contact.nickname !== '' ? contact.nickname : contact.email).charAt(0).toUpperCase()}</span>
                <button type="button" className="ml-contact-main ml-quiet" onClick={() => editContact(contact)}>
                  <span className="ml-contact-title">{contact.nickname === '' ? contact.email : contact.nickname}</span>
                  <span className="ml-sub">{contact.email}</span>
                </button>
                {names.slice(0, 2).map(name => (
                  <span key={name} className="ml-tagchip">
                    {name}
                  </span>
                ))}
                {names.length > 2 && (
                  <span className="ml-tagchip" title={names.join(', ')}>
                    {`+${names.length - 2}`}
                  </span>
                )}
                <button type="button" className="ml-chip-x" aria-label={`${dict['common.delete']}: ${contact.email}`} onClick={() => setDeleting({ kind: 'contact', id: contact.id })}>
                  <Trash />
                </button>
              </div>
            )
          })}
        </div>

        <div className="ml-selectionbar">
          <span className="ml-grow ml-hint">{selected.length > 0 ? `${selected.length}` : ''}</span>
          <MultiSelect label={dict['contacts.assignTags']} values={assignTagIds} options={tags.map(tag => ({ value: tag.id, label: tag.name }))} onChange={setAssignTagIds} />
          <button type="button" className="ml-btn ml-btn-sm" disabled={selected.length === 0 || assignTagIds.length === 0} onClick={() => void assignTags()}>
            {dict['contacts.assignTags']}
          </button>
        </div>

        <button type="button" className="ml-btn ml-attach-btn" onClick={() => setImportOpen(true)}>
          {dict['contacts.importButton']}
        </button>
      </div>

      <div>
        <div className="ml-card">
          <p className="ml-card-title">{form.id === null ? dict['contacts.newContact'] : dict['contacts.editContact']}</p>
          <label className="ml-label" htmlFor="ml-contact-email">
            {dict['contacts.email']}
          </label>
          <input id="ml-contact-email" type="text" className="ml-input" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} />
          <label className="ml-label" htmlFor="ml-contact-name">
            {dict['contacts.name']}
          </label>
          <input id="ml-contact-name" type="text" className="ml-input" value={form.nickname} onChange={event => setForm({ ...form, nickname: event.target.value })} />
          <span className="ml-label">{dict['contacts.tags']}</span>
          <MultiSelect label={dict['contacts.tags']} values={form.tagIds} options={tags.map(tag => ({ value: tag.id, label: tag.name }))} onChange={tagIds => setForm({ ...form, tagIds })} />
          <label className="ml-label" htmlFor="ml-contact-notes">
            {dict['contacts.notes']}
          </label>
          <textarea id="ml-contact-notes" className="ml-textarea" value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} />
          <div className="ml-actions">
            <button type="button" className="ml-quiet" onClick={() => setForm(emptyForm())}>
              {dict['contacts.newContact']}
            </button>
            <span className="ml-grow" />
            <button type="button" className="ml-btn ml-btn-primary" onClick={() => void saveContact()}>
              {dict['common.save']}
            </button>
          </div>
        </div>

        <div className="ml-card">
          <p className="ml-card-title">{dict['contacts.manageTags']}</p>
          <div className="ml-row">
            <input type="text" className="ml-input" aria-label={dict['contacts.tagSearch']} placeholder={dict['contacts.tagSearch']} value={tagFilter} onChange={event => setTagFilter(event.target.value)} />
          </div>
          <div className="ml-list">
            {visibleTags.map(tag => (
              <div key={tag.id} className="ml-contact-row">
                <span className="ml-grow">{tag.name}</span>
                <button type="button" className="ml-chip-x" aria-label={`${dict['common.delete']}: ${tag.name}`} onClick={() => setDeleting({ kind: 'tag', id: tag.id })}>
                  <Trash />
                </button>
              </div>
            ))}
          </div>
          <div className="ml-row">
            <input
              type="text"
              className="ml-input"
              aria-label={dict['contacts.newTag']}
              placeholder={dict['contacts.newTag']}
              value={newTag}
              onChange={event => setNewTag(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') void addTag()
              }}
            />
            <button type="button" className="ml-btn ml-btn-sm" onClick={() => void addTag()}>
              {dict['common.add']}
            </button>
          </div>
        </div>

        {error !== null && (
          <p className="ml-alert" role="alert">
            {error}
          </p>
        )}
      </div>

      {importOpen && (
        <ImportDialog bridge={bridge} dict={dict} closeLabel={closeLabel} onClose={() => setImportOpen(false)} onImported={() => void reloadContacts()} />
      )}

      {deleting !== null && (
        <Dialog
          title={deleting.kind === 'contact' ? dict['contacts.deleteAction'] : dict['contacts.tagDeleteAction']}
          closeLabel={closeLabel}
          onClose={() => setDeleting(null)}
          actions={
            <>
              <button type="button" className="ml-btn" onClick={() => setDeleting(null)}>
                {dict['common.cancel']}
              </button>
              <button type="button" className="ml-btn ml-btn-danger" onClick={() => void deleteConfirmed()}>
                {dict['common.delete']}
              </button>
            </>
          }
        >
          <p>{deleting.kind === 'contact' ? dict['contacts.deleteConfirm'] : dict['contacts.tagDeleteConfirm']}</p>
        </Dialog>
      )}
    </div>
  )
}
