import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAccountSync } from '../components/account-sync.tsx'
import { Button } from '../components/ui/button.tsx'
import { ConfirmDialog } from '../components/ui/dialog.tsx'
import { downloadUnreadableCopy } from '../components/use-sign-out.tsx'
import { useGuestState, useGuestStore } from '../store/guest-store.ts'

/** Saves the data of a plan that could not be read as a file. */
function DownloadUnreadable() {
  const { t } = useTranslation('board')
  const raw = useGuestStore().unreadableCopy()
  if (raw === null) return null
  return (
    <Button size="sm" onClick={() => downloadUnreadableCopy(raw)}>
      <Download aria-hidden className="size-4" />
      {t('storage.downloadUnreadable')}
    </Button>
  )
}

/** Says that the stored plan could not be read and offers its data, until a new plan takes its place. */
export function LoadErrorNotice() {
  const { t } = useTranslation('start')
  const store = useGuestStore()
  const { loadError } = useGuestState()
  if (!loadError) return null
  return (
    <div
      role="alert"
      className="mt-6 space-y-2 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-900 ring-1 ring-red-200 dark:bg-red-950/50 dark:text-red-100 dark:ring-red-900"
    >
      <p>{t('loadError')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <DownloadUnreadable />
        <Button size="sm" variant="ghost" onClick={() => store.dismissLoadError()}>
          {t('dismiss')}
        </Button>
      </div>
    </div>
  )
}

/** Why the new plan was not opened: the account can't be reached, or its session has ended. */
export function useOpenFailedText(): string {
  const { t } = useTranslation('start')
  const { user, sessionPending, sessionFailed } = useAccountSync()
  return t(user || sessionPending || sessionFailed ? 'openFailed' : 'openFailedSignedOut')
}

export function OpenFailed() {
  return (
    <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">
      {useOpenFailedText()}
    </p>
  )
}

/** What a new plan does to the one that is there: replaces it, leaves it in the account, or gives up unreadable data. */
export type ReplaceKind = 'replace' | 'replaceLinked' | 'replaceUnreadable'

export function ReplacePlanDialog({
  kind,
  open,
  onOpenChange,
  onConfirm,
}: {
  kind: ReplaceKind
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('start')
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${kind}.title`)}
      description={t(`${kind}.description`)}
      confirmLabel={t(`${kind}.confirm`)}
      destructive={kind === 'replace'}
      onConfirm={onConfirm}
    >
      {kind === 'replaceUnreadable' ? (
        <div className="mt-3">
          <DownloadUnreadable />
        </div>
      ) : null}
    </ConfirmDialog>
  )
}
