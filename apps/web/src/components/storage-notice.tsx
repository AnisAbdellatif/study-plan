import type { Plan } from '@study-plan/shared'
import { Download, TriangleAlert } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn.ts'
import { useGuestState, useGuestStore } from '../store/guest-store.ts'
import { useAccountSync } from './account-sync.tsx'
import { Button } from './ui/button.tsx'
import { ConfirmDialog } from './ui/dialog.tsx'
import { useExportPlan } from './use-export-plan.ts'
import { downloadUnreadableCopy } from './use-sign-out.tsx'

const EXPORT_REMINDER_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

function Notice({
  tone,
  children,
  actions,
}: {
  tone: 'warning' | 'danger'
  children: ReactNode
  actions: ReactNode
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'flex flex-col gap-3 rounded-lg px-4 py-3 text-sm sm:flex-row sm:items-center',
        tone === 'danger'
          ? 'bg-red-50 text-red-900 ring-1 ring-red-200 dark:bg-red-950/50 dark:text-red-100 dark:ring-red-900'
          : 'bg-amber-50 text-amber-950 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-100 dark:ring-amber-900',
      )}
    >
      <TriangleAlert aria-hidden className="hidden size-4 shrink-0 sm:block" />
      <p className="flex-1">{children}</p>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  )
}

/** Guest data lives only in this browser. Warn when saving fails and nudge regular exports. */
export function StorageNotice({ plan }: { plan: Plan }) {
  const { t } = useTranslation(['board', 'auth'])
  const store = useGuestStore()
  const { saveFailed, lastExportedAt, unreadable } = useGuestState()
  const exportPlan = useExportPlan()
  const { user, state, sync } = useAccountSync()
  /** The plan whose notice was put off; the next plan gets its own. */
  const [dismissedFor, setDismissedFor] = useState<string | null>(null)
  const dismissed = dismissedFor === plan.id
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const exportButton = (
    <Button size="sm" variant="secondary" onClick={() => exportPlan(plan)}>
      <Download aria-hidden className="size-4" />
      {t('header.export')}
    </Button>
  )

  if (unreadable !== undefined) {
    return (
      <>
        <Notice
          tone="danger"
          actions={
            <>
              <Button size="sm" variant="secondary" onClick={() => downloadUnreadableCopy(unreadable)}>
                <Download aria-hidden className="size-4" />
                {t('storage.downloadUnreadable')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmDiscard(true)}>
                {t('storage.discardUnreadable')}
              </Button>
            </>
          }
        >
          {t('storage.unreadable')}
        </Notice>
        <ConfirmDialog
          open={confirmDiscard}
          onOpenChange={setConfirmDiscard}
          title={t('storage.discardTitle')}
          description={t('storage.discardText')}
          confirmLabel={t('storage.discardConfirm')}
          destructive
          onConfirm={() => store.discardUnreadable()}
        />
      </>
    )
  }

  if (saveFailed) {
    return (
      <Notice tone="danger" actions={exportButton}>
        {t('storage.saveFailed')}
      </Notice>
    )
  }

  const laterButton = (
    <Button size="sm" variant="ghost" onClick={() => setDismissedFor(plan.id)}>
      {t('storage.later')}
    </Button>
  )

  // Signed in, but the plan is not in the account yet: one notice offers both ways to keep it safe.
  if (user !== null && state.kind === 'no_account_plan') {
    if (dismissed) return null
    return (
      <Notice
        tone="warning"
        actions={
          <>
            {state.limitReached ? null : (
              <Button size="sm" variant="primary" onClick={() => void sync.uploadLocal()}>
                {t('auth:sync.banner.upload')}
              </Button>
            )}
            {exportButton}
            {laterButton}
          </>
        }
      >
        {state.limitReached
          ? t('storage.limitReached')
          : state.gone
            ? t('storage.goneFromAccount')
            : t('storage.accountReminder')}
      </Notice>
    )
  }

  const exportIsStale =
    lastExportedAt === null || Date.now() - Date.parse(lastExportedAt) > EXPORT_REMINDER_DAYS * DAY_MS
  const hasChanges = plan.updatedAt !== plan.createdAt
  // A plan saved in the account survives cleared browser data, so the export reminder is not needed.
  const savedInAccount = user !== null && state.kind === 'synced'
  if (dismissed || !exportIsStale || !hasChanges || savedInAccount) return null

  return (
    <Notice
      tone="warning"
      actions={
        <>
          {exportButton}
          {laterButton}
        </>
      }
    >
      {t('storage.exportReminder')}
    </Notice>
  )
}
