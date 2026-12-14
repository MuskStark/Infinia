// Composer placeholder (card F2.1). The floating composer ships with F2.10;
// this disabled textarea only pins the layout geometry (floating card over
// the scroll area's lower edge, .composer-wrap/.composer in
// the ui-v1 mockup (archived outside the repository)) so later cards fill a stable frame.
import { useTranslation } from 'react-i18next'

export function ComposerPlaceholder() {
  const { t } = useTranslation()
  return (
    <div
      data-slot="composer-wrap"
      className="pointer-events-none shrink-0 bg-gradient-to-b from-transparent to-[color:var(--bg)] pt-4"
    >
      <div
        data-slot="composer"
        className="w-full rounded-[20px] border-[0.5px] border-[color:var(--border)] bg-[color:var(--bg)] p-3 shadow-[var(--shadow-sm)]"
      >
        <textarea
          data-slot="composer-input"
          aria-label={t('app.chat.composer.label')}
          placeholder={t('app.chat.composer.placeholder')}
          disabled
          rows={1}
          className="max-h-40 min-h-[26px] w-full resize-none border-0 bg-transparent text-[length:var(--fs-14)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] disabled:cursor-not-allowed focus:outline-none"
        />
      </div>
    </div>
  )
}
