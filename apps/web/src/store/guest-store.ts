import { createGuestDocument, type ParseFailure, type Plan, parseGuestDocument } from '@study-plan/shared'
import { createContext, useContext, useSyncExternalStore } from 'react'

export const STORAGE_KEY = 'study-plan:guest'
/** Raw data that could not be read is copied here before anything can overwrite it. */
export const BACKUP_KEY = 'study-plan:guest:unreadable'
export const EXPORT_KEY = 'study-plan:guest:last-export'

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** Runs `write` later, e.g. when the browser is idle. Without one, every plan change is written immediately. */
export type PersistScheduler = (write: () => void) => void

export interface GuestState {
  plan: Plan | null
  /** Set when stored data could not be read. */
  loadError: ParseFailure | null
  /** Set when the last write to browser storage failed, e.g. storage is blocked or full. */
  saveFailed: boolean
  lastExportedAt: string | null
  /**
   * Raw stored data that is neither readable nor backed up, e.g. because storage is full. It is the only copy, so
   * nothing is written over it until `discardUnreadable`.
   */
  unreadable?: string
}

export interface GuestStore {
  getState(): GuestState
  subscribe(listener: () => void): () => void
  /** Applies a pure plan operation, stamps updatedAt and persists. No-op without a plan. */
  updatePlan(update: (plan: Plan) => Plan): void
  replacePlan(plan: Plan | null): void
  markExported(at: Date): void
  dismissLoadError(): void
  /** The raw copy of a plan that could not be read, if this browser still holds one. */
  unreadableCopy(): string | null
  /** Gives up the unreadable data that blocks saving and stores the current plan instead. */
  discardUnreadable(): void
  /** Removes everything this store keeps in the browser, the unreadable copy included. */
  clear(): void
  /** Re-reads storage, e.g. after another tab changed it. */
  reload(): void
  /** Writes a plan change that is still waiting for the scheduler, e.g. when the page is hidden or closed. */
  flush(): void
}

export function createGuestStore(
  storage: StorageLike | null,
  now: () => Date = () => new Date(),
  schedulePersist?: PersistScheduler,
): GuestStore {
  const read = (key: string): string | null => {
    try {
      return storage?.getItem(key) ?? null
    } catch {
      return null
    }
  }

  const write = (key: string, value: string | null): boolean => {
    if (!storage) return false
    try {
      if (value === null) storage.removeItem(key)
      else storage.setItem(key, value)
      return true
    } catch {
      return false
    }
  }

  /** The stored plan as this tab last read or wrote it. */
  let stored: string | null = null

  const load = (): GuestState => {
    const lastExportedAt = read(EXPORT_KEY)
    const raw = read(STORAGE_KEY)
    stored = raw
    if (raw === null) return { plan: null, loadError: null, saveFailed: false, lastExportedAt }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = undefined
    }
    const result = parseGuestDocument(parsed)
    if (result.success)
      return { plan: result.document.plan, loadError: null, saveFailed: false, lastExportedAt }

    // An older copy is never overwritten: it can be the only one of another plan.
    const backup = read(BACKUP_KEY)
    const copied = backup === raw || (backup === null && write(BACKUP_KEY, raw))
    return {
      plan: null,
      loadError: result,
      saveFailed: false,
      lastExportedAt,
      ...(copied ? {} : { unreadable: raw }),
    }
  }

  let state = load()

  const persist = (plan: Plan | null): boolean => {
    if (state.unreadable !== undefined) return false
    const raw = plan === null ? null : JSON.stringify(createGuestDocument(plan))
    if (!write(STORAGE_KEY, raw)) return false
    stored = raw
    return true
  }

  const listeners = new Set<() => void>()
  const set = (next: GuestState) => {
    state = next
    for (const listener of listeners) listener()
  }

  // Serialising a plan with all module details is the expensive part of an edit. With a scheduler, quick edits
  // (a drag, typing a grade) are coalesced into one write of the latest plan.
  let pending: Plan | null = null
  let scheduled = false
  const flush = () => {
    scheduled = false
    const plan = pending
    pending = null
    if (!plan) return
    const saveFailed = !persist(plan)
    if (saveFailed !== state.saveFailed) set({ ...state, saveFailed })
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    updatePlan(update) {
      if (!state.plan) return
      const plan = { ...update(state.plan), updatedAt: now().toISOString() }
      if (!schedulePersist) {
        set({ ...state, plan, saveFailed: !persist(plan) })
        return
      }
      pending = plan
      set({ ...state, plan })
      if (!scheduled) {
        scheduled = true
        schedulePersist(flush)
      }
    },
    replacePlan(plan) {
      // Replacing is rare and must not be overtaken by an older pending write.
      pending = null
      // An export only covers the plan it was made from.
      const samePlan = plan?.id === state.plan?.id
      if (!samePlan) write(EXPORT_KEY, null)
      const saved = persist(plan)
      set({
        ...state,
        plan,
        loadError: null,
        saveFailed: plan !== null && !saved,
        lastExportedAt: samePlan ? state.lastExportedAt : null,
      })
    },
    markExported(at) {
      const value = at.toISOString()
      write(EXPORT_KEY, value)
      set({ ...state, lastExportedAt: value })
    },
    dismissLoadError() {
      set({ ...state, loadError: null })
    },
    unreadableCopy: () => state.unreadable ?? read(BACKUP_KEY),
    discardUnreadable() {
      const { unreadable: _discarded, ...rest } = state
      state = rest
      const saved = persist(rest.plan)
      set({ ...rest, loadError: null, saveFailed: rest.plan !== null && !saved })
    },
    clear() {
      pending = null
      stored = null
      for (const key of [STORAGE_KEY, BACKUP_KEY, EXPORT_KEY]) write(key, null)
      set({ plan: null, loadError: null, saveFailed: false, lastExportedAt: null })
    },
    reload() {
      // This tab's plan did not fit into storage and exists nowhere else.
      if (state.saveFailed) return
      // Nothing new in storage, so an edit still waiting to be written stays.
      if (read(STORAGE_KEY) === stored) return
      // Another tab wrote newer data; as before, the last write wins.
      pending = null
      set(load())
    },
    flush,
  }
}

function browserStorage(): StorageLike | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** Writes when the browser is idle, at the latest after a second; main.tsx flushes when the page is hidden. */
const whenIdle: PersistScheduler = (write) => {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(write, { timeout: 1000 })
  else window.setTimeout(write, 200)
}

export const guestStore = createGuestStore(browserStorage(), undefined, whenIdle)

export const GuestStoreContext = createContext<GuestStore>(guestStore)

export const useGuestStore = (): GuestStore => useContext(GuestStoreContext)

export function useGuestState(): GuestState {
  const store = useGuestStore()
  return useSyncExternalStore(store.subscribe, store.getState, store.getState)
}
