import type { Plan } from '@study-plan/shared'
import { useNavigate } from '@tanstack/react-router'
import { useAccountSync } from '../components/account-sync.tsx'
import { useGuestStore } from '../store/guest-store.ts'

/**
 * Opens a new plan in this browser. A plan that is linked to an account stays there: it is saved and unlinked first,
 * because replacing it here would overwrite it in the account too. The link outlives the session, so this also holds
 * while the session loads or can't be checked. `saveFirst`: the student was told that the open plan stays in the
 * account, which holds even if the account refused it in the meantime. Returns false and changes nothing when the
 * account can't be reached.
 */
export function useOpenPlan(): {
  isLinked: () => boolean
  openPlan: (next: Plan, saveFirst?: boolean) => Promise<boolean>
} {
  const store = useGuestStore()
  const { sync } = useAccountSync()
  const navigate = useNavigate()
  const isLinked = () => sync.mustSaveFirst()

  return {
    isLinked,
    openPlan: async (next, saveFirst = false) => {
      if ((saveFirst || isLinked()) && !(await sync.startNewPlan())) return false
      store.replacePlan(next)
      // Best effort: ask the browser not to evict guest data under storage pressure.
      void navigator.storage?.persist?.().catch(() => false)
      void navigate({ to: '/' })
      return true
    },
  }
}
