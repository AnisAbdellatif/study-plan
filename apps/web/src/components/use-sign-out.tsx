import { useNavigate } from '@tanstack/react-router'
import { Download } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appGradeKeyring } from '../lib/app-grade-keyring.ts'
import { authClient } from '../lib/auth-client.ts'
import { type AuthError, authResult, describeAuthError } from '../lib/auth-client-errors.ts'
import { downloadFile } from '../lib/files.ts'
import type { PlanSync } from '../lib/plan-sync.ts'
import { useGuestState, useGuestStore } from '../store/guest-store.ts'
import { ASSISTANT_CONSENT_KEY } from './study-assistant.tsx'
import { forgetOtherConversations } from './study-assistant-store.ts'
import { Button } from './ui/button.tsx'
import { ConfirmDialog, Dialog } from './ui/dialog.tsx'
import { useExportPlan } from './use-export-plan.ts'

/** The assistant's conversations and the consent to it are personal, so the next person at this browser starts anew. */
export function forgetAssistant(): void {
  forgetOtherConversations(null)
  try {
    window.localStorage.removeItem(ASSISTANT_CONSENT_KEY)
  } catch {
    // Storage is blocked, so nothing was stored either.
  }
}

/** The stored data of a plan that could not be read, as it is, so a later version can still open it. */
export const downloadUnreadableCopy = (raw: string): void =>
  downloadFile('study-plan-unreadable.json', raw, 'application/json')

/**
 * Signing out leaves nothing of the account's plan behind in this browser. Edits are saved first; what the account
 * doesn't have is only given up after asking. Local data goes once the server confirmed the sign-out: the plan, its
 * link and backup copy, the grade key and the assistant consent. `element` holds the dialogs and must be rendered.
 *
 * Takes the value of useAccountSync(), because account-sync.tsx uses this hook itself.
 */
export function useSignOut({ sync, user }: { sync: PlanSync; user: { id: string } | null }): {
  signOut: () => Promise<void>
  busy: boolean
  element: ReactNode
} {
  const { t } = useTranslation(['auth', 'board', 'common'])
  const store = useGuestStore()
  const { plan } = useGuestState()
  const navigate = useNavigate()
  const exportPlan = useExportPlan()
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<AuthError | null>(null)

  /** `givenUp`: the student agreed to lose what is not in the account. */
  const finish = async (givenUp: boolean) => {
    setBusy(true)
    setError(null)
    const before = store.getState().plan
    try {
      const result = await authResult(authClient.signOut())
      if (result.error) {
        setError(result.error)
        return
      }
      // Another account's unsaved plan, or an edit made during the request, waits for the next sign-in.
      if (sync.getState().kind === 'foreign_plan' || (!givenUp && store.getState().plan !== before)) {
        sync.endSession()
        return
      }
      sync.stop()
      store.clear()
      forgetAssistant()
      // The provider removes all keys once the session is gone, so a failure here gets a second try.
      if (user) await appGradeKeyring.forget(user.id).catch(() => undefined)
      await navigate({ to: '/start' })
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    // Another account's plan is neither saved nor removed here.
    if (sync.getState().kind === 'foreign_plan') return finish(false)
    setBusy(true)
    const saved = await sync.flush()
    setBusy(false)
    if (saved && store.unreadableCopy() === null) await finish(false)
    else setAsking(true)
  }

  const unreadable = asking ? store.unreadableCopy() : null
  const element = (
    <>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('signOut.unsavedTitle')}
        description={t('signOut.unsavedText')}
        confirmLabel={t('signOut.unsavedConfirm')}
        destructive
        onConfirm={() => void finish(true)}
      >
        <div className="mt-3 flex flex-wrap gap-2">
          {plan ? (
            <Button size="sm" onClick={() => exportPlan(plan)}>
              <Download aria-hidden className="size-4" />
              {t('board:header.export')}
            </Button>
          ) : null}
          {unreadable !== null ? (
            <Button size="sm" onClick={() => downloadUnreadableCopy(unreadable)}>
              <Download aria-hidden className="size-4" />
              {t('board:storage.downloadUnreadable')}
            </Button>
          ) : null}
        </div>
      </ConfirmDialog>
      <Dialog
        open={error !== null}
        onOpenChange={(open) => {
          if (!open) setError(null)
        }}
        title={t('signOut.failedTitle')}
      >
        <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">
          {t('signOut.failedText')} {error ? describeAuthError(error) : null}
        </p>
        <div className="mt-4 flex justify-end">
          <Button onClick={() => setError(null)}>{t('common:actions.close')}</Button>
        </div>
      </Dialog>
    </>
  )
  return { signOut, busy, element }
}
