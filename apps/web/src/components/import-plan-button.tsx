import { type ParseFailure, type Plan, parseGuestDocument } from '@study-plan/shared'
import { Upload } from 'lucide-react'
import { type ChangeEvent, type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appGradeKeyring } from '../lib/app-grade-keyring.ts'
import { createGradeSealer } from '../lib/grade-sealer.ts'
import { useOpenFailedText } from '../routes/start-load-error.tsx'
import { useOpenPlan } from '../routes/start-open-plan.ts'
import { useGuestState, useGuestStore } from '../store/guest-store.ts'
import { useAccountSync } from './account-sync.tsx'
import { useAnnounce } from './announcer.tsx'
import { Button, type ButtonProps } from './ui/button.tsx'
import { ConfirmDialog, Dialog } from './ui/dialog.tsx'

/** Message keys in the `dialogs` namespace for each reason a file cannot be imported. */
export const IMPORT_ERRORS = {
  not_a_plan: 'importPlan.errors.not_a_plan',
  newer_version: 'importPlan.errors.newer_version',
  invalid: 'importPlan.errors.invalid',
} as const satisfies Record<ParseFailure['reason'], string>

/**
 * Restoring a plan file: `open` shows the file picker, `element` holds the hidden input and the dialogs and must be
 * rendered once. Split from the button so a menu item can open the same picker.
 */
export function useImportPlan(): { open: () => void; element: ReactNode } {
  const { t } = useTranslation(['dialogs', 'common', 'start'])
  const store = useGuestStore()
  const { plan } = useGuestState()
  const { isLinked, openPlan } = useOpenPlan()
  const openFailedText = useOpenFailedText()
  const announce = useAnnounce()
  const inputRef = useRef<HTMLInputElement>(null)
  const { user } = useAccountSync()
  /** Counts picked files, so a slow read can't overwrite a later one. */
  const latestRead = useRef(0)
  /** The plan to import and the one it was offered to replace; another plan opened meanwhile closes the dialog. */
  const [pending, setPending] = useState<{
    plan: Plan
    replaces: string | null
    /** The current plan stays in the account instead of being replaced. */
    linked: boolean
    gradesLost: boolean
  } | null>(null)
  const [error, setError] = useState<{
    reason: ParseFailure['reason'] | 'open_failed'
    details?: string
  } | null>(null)

  const apply = async (next: Plan, saveFirst: boolean) => {
    setPending(null)
    if (await openPlan(next, saveFirst)) announce(t('importPlan.announced', { name: next.name }))
    else setError({ reason: 'open_failed' })
  }

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    latestRead.current += 1
    const read = latestRead.current

    let data: unknown
    try {
      data = JSON.parse(await file.text())
    } catch {
      if (read === latestRead.current) setError({ reason: 'not_a_plan' })
      return
    }
    if (read !== latestRead.current) return
    const result = parseGuestDocument(data)
    if (!result.success) {
      setError({ reason: result.reason, details: result.details })
      return
    }
    let next = result.document.plan
    let gradesLost = false
    if (result.document.encryptedGrades) {
      // Cut out of an account download: only the account's key on this device reads the grades.
      const opened = user
        ? await createGradeSealer(appGradeKeyring)
            .open(user.id, result.document)
            .catch(() => null)
        : null
      if (read !== latestRead.current) return
      if (opened) next = opened.plan
      else gradesLost = true
    }
    const current = store.getState().plan
    const linked = isLinked()
    if (current || linked || gradesLost)
      setPending({ plan: next, replaces: current?.id ?? null, linked, gradesLost })
    else await apply(next, false)
  }

  const element = (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        aria-label={t('importPlan.fileInput')}
        onChange={onFile}
      />
      <ConfirmDialog
        open={pending !== null && pending.replaces === (plan?.id ?? null)}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
        title={t(
          pending?.linked
            ? 'start:replaceLinked.title'
            : plan
              ? 'importPlan.replaceTitle'
              : 'importPlan.withoutGradesTitle',
        )}
        description={
          <>
            {pending?.linked
              ? t('start:replaceLinked.description')
              : plan
                ? t('importPlan.replaceDescription', { name: pending?.plan.name ?? '' })
                : null}{' '}
            {pending?.gradesLost ? t('importPlan.gradesLost') : null}
          </>
        }
        confirmLabel={t(
          pending?.linked
            ? 'start:replaceLinked.confirm'
            : plan
              ? 'importPlan.replace'
              : 'importPlan.withoutGrades',
        )}
        destructive={!pending?.linked}
        onConfirm={() => {
          if (pending) void apply(pending.plan, pending.linked)
        }}
      />
      <Dialog
        open={error !== null}
        onOpenChange={(open) => {
          if (!open) setError(null)
        }}
        title={t('importPlan.failedTitle')}
        description={
          error?.reason === 'open_failed'
            ? openFailedText
            : error
              ? t(IMPORT_ERRORS[error.reason])
              : undefined
        }
      >
        {error?.details ? (
          <details className="text-xs text-zinc-600 dark:text-zinc-400">
            <summary className="cursor-pointer">{t('importPlan.technicalDetails')}</summary>
            <section
              aria-label={t('importPlan.technicalDetails')}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users scroll long details with the arrow keys
              tabIndex={0}
              className="mt-2 max-h-48 overflow-auto focus-visible:outline-2 focus-visible:outline-indigo-500"
            >
              <pre className="whitespace-pre-wrap">{error.details}</pre>
            </section>
          </details>
        ) : null}
        <div className="mt-4 flex justify-end">
          <Button onClick={() => setError(null)}>{t('common:actions.close')}</Button>
        </div>
      </Dialog>
    </>
  )

  return { open: () => inputRef.current?.click(), element }
}

export function ImportPlanButton({
  label,
  labelClassName,
  variant = 'secondary',
  size = 'md',
  className,
}: {
  label?: string
  /** Classes for the text label, e.g. to show it only on larger screens while keeping it for screen readers. */
  labelClassName?: string
} & Pick<ButtonProps, 'variant' | 'size' | 'className'>) {
  const { t } = useTranslation('dialogs')
  const importer = useImportPlan()
  return (
    <>
      <Button variant={variant} size={size} className={className} onClick={importer.open}>
        <Upload aria-hidden className="size-4" />
        <span className={size === 'icon' ? 'sr-only' : labelClassName}>{label ?? t('importPlan.label')}</span>
      </Button>
      {importer.element}
    </>
  )
}
