import { Categories, PublisherPackageSchema, type PublisherPackage } from '@infinia/v2-protocol'
import { useState } from 'react'

import { Button, Field, Input, INPUT_CLASS, Notice, Select } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { api, errorFieldOf } from '../../lib/api.js'
import { errorKeyOf } from '../../lib/errors.js'
import {
  PACKAGE_FIELD_ERROR_KEYS,
  buildCreateBody,
  buildUpdateBody,
  formInputOf,
  isPackageFormField,
  packageFormErrors,
  type PackageFormField,
  type PackageFormInput,
} from './model.js'

/** The description keeps the input's look but grows to four rows (R21). */
const TEXTAREA_CLASS = INPUT_CLASS.replace('h-10 ', 'h-24 py-2 ')

const EMPTY_FORM: PackageFormInput = {
  id: '',
  name: '',
  summary: '',
  description: '',
  category: 'productivity',
  iconEmoji: '',
  tags: '',
  homepage: '',
  repository: '',
}

/**
 * Create and edit share this form (R21 as revised on 2026-12-12). In
 * `create` mode it POSTs the new package and reports through
 * {@link PackageFormCreateProps.onCreated}; in `edit` mode it prefills the
 * package's values, disables the id, PATCHes only the changed fields and
 * reports through `onSaved`, with `onCancel` closing it and non-field
 * errors bubbling to the card through `onError`.
 */
export type PackageFormProps =
  | { mode: 'create'; onCreated: (pkg: PublisherPackage) => void }
  | {
      mode: 'edit'
      initial: PublisherPackage
      onSaved: (pkg: PublisherPackage) => void
      onCancel: () => void
      onError: (error: unknown) => void
    }

export function PackageForm(props: PackageFormProps) {
  const { t } = useI18n()
  const initial = props.mode === 'edit' ? props.initial : null
  // Narrowed out of the union once: closures below cannot re-narrow `props`.
  const onCreated = props.mode === 'create' ? props.onCreated : null
  const onSaved = props.mode === 'edit' ? props.onSaved : null
  const onCancel = props.mode === 'edit' ? props.onCancel : null
  const onError = props.mode === 'edit' ? props.onError : null
  const [form, setForm] = useState<PackageFormInput>(() => (initial !== null ? formInputOf(initial) : EMPTY_FORM))
  const [invalid, setInvalid] = useState<PackageFormField[]>([])
  const [busy, setBusy] = useState(false)
  const [errorKey, setErrorKey] = useState<keyof Messages | null>(null)

  const updateBody = initial !== null ? buildUpdateBody(form, initial) : null

  function set<Field extends keyof PackageFormInput>(field: Field, value: PackageFormInput[Field]): void {
    setForm((current) => ({ ...current, [field]: value }))
    setInvalid((current) => current.filter((item) => item !== field))
  }

  async function submit(): Promise<void> {
    const failed = packageFormErrors(form, initial !== null)
    setInvalid(failed)
    if (failed.length > 0) return
    if (initial !== null && updateBody === null) return
    setBusy(true)
    setErrorKey(null)
    try {
      const answer =
        initial === null
          ? await api.post('/api/v1/store/publisher/packages', buildCreateBody(form))
          : await api.patch(`/api/v1/store/publisher/packages/${initial.id}`, updateBody)
      const parsed = PublisherPackageSchema.parse(answer)
      if (initial === null) onCreated?.(parsed)
      else onSaved?.(parsed)
    } catch (error) {
      const field = errorFieldOf(error)
      if (field !== null && isPackageFormField(field)) {
        setInvalid([field])
      } else if (initial !== null && onError !== null) {
        onError(error)
      } else {
        setErrorKey(errorKeyOf(error))
      }
    } finally {
      setBusy(false)
    }
  }

  const errorOf = (field: PackageFormField): string => (invalid.includes(field) ? t(PACKAGE_FIELD_ERROR_KEYS[field]) : '')

  return (
    <form className="flex flex-col gap-4 border-t border-[color:var(--border)] pt-4" onSubmit={(event) => event.preventDefault()}>
      {errorKey !== null && <Notice kind="error">{t(errorKey)}</Notice>}
      <Field id="dev-package-id" label={t('account.developer.form.id')} error={errorOf('id')}>
        <Input id="dev-package-id" value={form.id} disabled={initial !== null} onChange={(event) => set('id', event.target.value)} />
      </Field>
      <Field id="dev-package-name" label={t('account.developer.form.name')} error={errorOf('name')}>
        <Input id="dev-package-name" value={form.name} onChange={(event) => set('name', event.target.value)} />
      </Field>
      <Field id="dev-package-summary" label={t('account.developer.form.summary')} error={errorOf('summary')}>
        <Input id="dev-package-summary" value={form.summary} onChange={(event) => set('summary', event.target.value)} />
      </Field>
      <Field id="dev-package-category" label={t('account.developer.form.category')}>
        <Select
          id="dev-package-category"
          value={form.category}
          onChange={(event) => set('category', event.target.value as PackageFormInput['category'])}
        >
          {Categories.map((category) => (
            <option key={category} value={category}>
              {t(`account.category.${category}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="dev-package-icon" label={t('account.developer.form.icon')} error={errorOf('iconEmoji')}>
        <Input id="dev-package-icon" value={form.iconEmoji} onChange={(event) => set('iconEmoji', event.target.value)} />
      </Field>
      <Field id="dev-package-tags" label={t('account.developer.form.tags')} error={errorOf('tags')}>
        <Input
          id="dev-package-tags"
          value={form.tags}
          placeholder={t('account.developer.form.tagsPlaceholder')}
          onChange={(event) => set('tags', event.target.value)}
        />
      </Field>
      <Field id="dev-package-description" label={t('account.developer.form.description')} error={errorOf('description')}>
        <textarea
          id="dev-package-description"
          className={TEXTAREA_CLASS}
          value={form.description}
          onChange={(event) => set('description', event.target.value)}
        />
      </Field>
      <Field id="dev-package-homepage" label={t('account.developer.form.homepage')} error={errorOf('homepage')}>
        <Input id="dev-package-homepage" value={form.homepage} onChange={(event) => set('homepage', event.target.value)} />
      </Field>
      <Field id="dev-package-repository" label={t('account.developer.form.repository')} error={errorOf('repository')}>
        <Input id="dev-package-repository" value={form.repository} onChange={(event) => set('repository', event.target.value)} />
      </Field>
      <div className="flex items-center gap-2">
        <Button variant="primary" busy={busy} disabled={initial !== null && updateBody === null} onClick={() => void submit()}>
          {initial !== null ? t('account.profile.save') : t('account.developer.create')}
        </Button>
        {initial !== null && onCancel !== null && (
          <Button variant="secondary" onClick={onCancel}>
            {t('account.developer.action.cancel')}
          </Button>
        )}
      </div>
    </form>
  )
}
