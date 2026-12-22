import { createGuestDocument, type Plan } from '@study-plan/shared'
import type { GuestStore, StorageLike } from '../store/guest-store.ts'
import { ApiError, type PlanApi, type SaveResult, type StoredPlan } from './api.ts'
import { GradesLockedError, GradesUnreadableError } from './grade-crypto.ts'
import type { GradeSealer, OpenedDocument } from './grade-sealer.ts'

/** Which account plan the plan in this browser belongs to. */
export const LINK_KEY = 'study-plan:account-link'
/** The account for which the next plan created in this browser becomes a new account plan, see startNewPlan. */
export const NEW_PLAN_KEY = 'study-plan:account-new-plan'
/** The browser plan that is in no account, but was meant for one: deleted elsewhere, or the account was full. */
export const NOT_UPLOADED_KEY = 'study-plan:account-not-uploaded'
/** The account whose session left an unreadable copy in this browser, see GuestStore.unreadableCopy. */
export const COPY_OWNER_KEY = 'study-plan:account-unreadable-copy'

export interface AccountLink {
  userId: string
  planId: string
  /** Server revision the browser last saw. */
  revision: number
  /** The plan's updatedAt at the last successful sync. A different value means unsaved local changes. */
  syncedUpdatedAt: string
  /** The plan's updatedAt when it is only marked unsaved because its grades have to be encrypted again. */
  resealing?: string
}

interface NotUploaded {
  userId: string
  /** The browser plan's own id, so the next plan made here is not taken for it. */
  localPlanId: string
  gone?: boolean
}

export type SyncState =
  | { kind: 'signed_out' }
  | { kind: 'loading' }
  /** The session ended while the plan had edits the account doesn't have. It stays that account's for the next sign-in. */
  | { kind: 'session_ended' }
  /** This browser holds another account's plan with unsaved edits. It is neither shown nor uploaded. */
  | { kind: 'foreign_plan' }
  /**
   * Signed in, but the browser plan is not in the account (yet). It can be uploaded, unless the account already
   * holds as many plans as it may (`limitReached`). `gone`: it was in the account and was deleted elsewhere.
   */
  | { kind: 'no_account_plan'; limitReached?: boolean; gone?: boolean }
  /**
   * Signed in, and the student has to say which plan to keep: the account and this browser have plans that were
   * never linked, or another device saved the linked plan while this browser has unsaved edits to it.
   */
  | { kind: 'choose'; remote: StoredPlan }
  | { kind: 'saving' }
  | { kind: 'synced'; savedAt: string; notice?: 'remote_newer' }
  /** Saving or loading failed, e.g. offline. The next change or retry() tries again. */
  | { kind: 'error' }
  /** The grades are encrypted and this device has no key yet. The password unlocks them, then resume(). */
  | { kind: 'locked' }
  /**
   * The account plan's grades were encrypted with a key this device doesn't have, usually from before a password
   * reset. The earlier password reads them (then resume()), or discardUnreadableGrades() goes on without them.
   */
  | { kind: 'grades_unreadable'; remote: StoredPlan }

export interface PlanSyncOptions {
  store: GuestStore
  api: Pick<PlanApi, 'list' | 'get' | 'create' | 'update' | 'remove'>
  /** Encrypts grades before they go to the account and decrypts them when a plan comes back. */
  grades: GradeSealer
  storage: StorageLike | null
  /** Pause after the last edit before saving. */
  debounceMs: number
}

/** `nextId` is the plan that took the place of the deleted one, or null when the browser is left without a plan. */
export type DeleteResult = { status: 'failed' } | { status: 'deleted'; nextId: string | null }

/** States in which nothing is saved: a decision or the password comes first. */
const PAUSED: ReadonlySet<SyncState['kind']> = new Set([
  'signed_out',
  'session_ended',
  'foreign_plan',
  'choose',
  'locked',
  'grades_unreadable',
])

/** All tabs share the browser plan and its link, so they save one at a time. */
const inOneTab = <T>(run: () => Promise<T>): Promise<T> => {
  const locks: LockManager | undefined = globalThis.navigator?.locks
  return locks ? (locks.request('study-plan:sync', run) as Promise<T>) : run()
}

/** Thrown after the state already says what happened, so callers only stop. */
class SyncPaused extends Error {}

const hasUnsavedEdits = (plan: Plan | null, link: AccountLink | null): boolean =>
  plan !== null && plan.updatedAt !== link?.syncedUpdatedAt

/** Whether both are the same version of a plan; the server returns object keys in another order. */
const samePlan = (a: Plan, b: Plan): boolean => {
  const canonical = (plan: Plan) =>
    JSON.stringify(plan, (_key, value: unknown) =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1)))
        : value,
    )
  return a.updatedAt === b.updatedAt && canonical(a) === canonical(b)
}

/** The link for a browser plan that is the account's version. */
const linkTo = (remote: StoredPlan, { plan, needsReseal }: OpenedDocument, userId: string): AccountLink => ({
  userId,
  planId: remote.id,
  revision: remote.revision,
  // A copy that has to be encrypted again is marked unsaved.
  ...(needsReseal ? { syncedUpdatedAt: '', resealing: plan.updatedAt } : { syncedUpdatedAt: plan.updatedAt }),
})

function isLink(value: unknown): value is AccountLink {
  if (typeof value !== 'object' || value === null) return false
  const link = value as Record<string, unknown>
  return (
    typeof link.userId === 'string' &&
    typeof link.planId === 'string' &&
    typeof link.revision === 'number' &&
    typeof link.syncedUpdatedAt === 'string'
  )
}

/**
 * Keeps the browser plan and the account plan in step. The browser store stays the source the UI reads;
 * this class mirrors it to the server, with the grades encrypted. The browser plan is only replaced once its edits
 * are saved or the student gave them up, so when another device saved in between, the student chooses.
 *
 * Whose plan it is stands in browser storage (the link, NEW_PLAN_KEY or NOT_UPLOADED_KEY) until then, also when the
 * session ends: no other account gets to see it, and it goes back to where it belongs after the next sign-in.
 */
export class PlanSync {
  readonly #options: PlanSyncOptions
  #state: SyncState = { kind: 'signed_out' }
  readonly #listeners = new Set<() => void>()
  #userId: string | null = null
  #unsubscribe: (() => void) | null = null
  #timer: ReturnType<typeof setTimeout> | null = null
  #pushing: Promise<void> | null = null
  #pushAgain = false
  /** False until the account's plans were compared with this browser; a retry then starts over. */
  #connected = false
  /** The last plan sent, to recognise our own save when its answer got lost. */
  #sent: Plan | null = null
  /** The stored link when `choose` was asked; another tab may answer, and open another plan, in the meantime. */
  #askedAbout: string | null = null
  /** Records that browser storage did not take; they last as long as this page. */
  readonly #unstored = new Map<string, string>()

  constructor(options: PlanSyncOptions) {
    this.#options = options
  }

  getState = (): SyncState => this.#state

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /** Starts syncing for a signed-in user. Safe to call repeatedly with the same user. */
  async start(userId: string): Promise<void> {
    if (this.#userId === userId) return
    this.#detach()
    this.#userId = userId
    this.#unsubscribe = this.#options.store.subscribe(() => this.#onStoreChange())
    this.#set({ kind: 'loading' })

    const { store } = this.#options
    const copyLeft = store.unreadableCopy() !== null
    if (!copyLeft) this.#write(COPY_OWNER_KEY, null)
    const copyOwner = this.#read(COPY_OWNER_KEY)
    if (this.#isForeign(userId) || (copyOwner !== null && copyOwner !== userId)) {
      if (copyLeft || hasUnsavedEdits(store.getState().plan, this.#readLink())) {
        this.#set({ kind: 'foreign_plan' })
        return
      }
      store.clear()
      this.#forgetOwner()
    }

    try {
      await this.#connect(userId)
      if (this.#userId === userId) this.#connected = true
    } catch (error) {
      this.#handle(error, userId)
    }
  }

  async #connect(userId: string): Promise<void> {
    const summaries = await this.#options.api.list()
    if (this.#userId !== userId) return

    const { store } = this.#options
    const link = this.#readLink()
    const local = store.getState().plan
    const linked = link ? summaries.find((summary) => summary.id === link.planId) : undefined
    if (link && linked) {
      if (this.#isSaved() && (!local || linked.revision !== link.revision)) {
        if ((await this.#loadRemote(linked.id, userId)) || this.#userId !== userId) return
      }
      this.#set({ kind: 'synced', savedAt: linked.updatedAt })
      await this.#push()
      return
    }
    if (link) {
      this.#writeLink(null)
      if (local) this.#writeNotUploaded({ userId, localPlanId: local.id, gone: true })
    }
    const notUploaded = this.#readNotUploaded()
    if (notUploaded) {
      this.#set({ kind: 'no_account_plan', ...(notUploaded.gone ? { gone: true } : {}) })
      return
    }

    if (this.#uploadsNext()) {
      this.#set({ kind: 'no_account_plan' })
      await this.#push()
      return
    }
    const latest = summaries[0]
    if (!latest) {
      this.#set({ kind: 'no_account_plan' })
      return
    }
    if (!local && ((await this.#loadRemote(latest.id, userId)) || this.#userId !== userId)) return
    const remote = await this.#options.api.get(latest.id)
    if (this.#userId === userId) this.#set({ kind: 'choose', remote })
  }

  /** Starts over after a key became available, e.g. the student entered the password on this device. */
  async resume(): Promise<void> {
    const userId = this.#userId
    if (!userId) return
    // The unreadable plan can be one the student was switching to, not the one linked to this browser.
    const opening = this.#state.kind === 'grades_unreadable' ? this.#state.remote.id : null
    this.#detach()
    await this.start(userId)
    if (opening && this.linkedPlanId() !== null) await this.switchTo(opening)
  }

  /** Stops syncing, e.g. after signing out. The plan stays in this browser, unlinked from the account. */
  stop(): void {
    this.#detach()
    this.#forgetOwner()
    this.#set({ kind: 'signed_out' })
  }

  /**
   * The session ended without the sign-out button. An account's plan must not stay in this browser, unless it has
   * edits that exist nowhere else. A plan that never belonged to an account stays.
   */
  endSession(): void {
    const { store } = this.#options
    const owner = this.linkedUserId()
    if (store.unreadableCopy() === null) this.#write(COPY_OWNER_KEY, null)
    else if (owner !== null) this.#write(COPY_OWNER_KEY, owner)

    const { plan } = store.getState()
    if (owner !== null && plan && hasUnsavedEdits(plan, this.#readLink())) {
      this.#detach()
      const record = () => this.#read(LINK_KEY) ?? this.#read(NEW_PLAN_KEY)
      const kept = record()
      // Once the student removed or replaced the plan, the next one must not be saved over it at the next sign-in.
      this.#unsubscribe = store.subscribe(() => {
        if (store.getState().plan?.id === plan.id) return
        if (record() === kept) return this.stop()
        // Another tab signed in and opened a plan, so the record is no longer about the kept one.
        this.#detach()
        this.#set({ kind: 'signed_out' })
      })
      this.#set({ kind: 'session_ended' })
      return
    }
    this.stop()
    if (owner !== null) store.replacePlan(null)
  }

  /** Resolves `foreign_plan` by giving up the other account's plan and its unsaved edits. */
  async discardForeignPlan(): Promise<void> {
    if (this.#state.kind !== 'foreign_plan' || !this.#userId) return
    const { store } = this.#options
    // Only an unreadable copy can be the other account's, next to a plan made while nobody was signed in.
    const own = this.#isForeign(this.#userId) ? null : store.getState().plan
    store.clear()
    if (own) store.replacePlan(own)
    else this.#forgetOwner()
    await this.resume()
  }

  /** The account the browser plan belongs to, if any; it outlives the session in storage. */
  linkedUserId(): string | null {
    return this.#readLink()?.userId ?? this.#read(NEW_PLAN_KEY) ?? this.#readNotUploaded()?.userId ?? null
  }

  /** Whether the browser plan is a copy of one in an account, also while the session can't be checked. */
  isInAccount(): boolean {
    return this.#readLink() !== null
  }

  /**
   * Whether the browser plan has to be saved and unlinked (startNewPlan) before another one takes its place. A plan
   * the account did not take is only here, so replacing it is the student's choice, unless it is another account's.
   */
  mustSaveFirst(): boolean {
    if (this.isInAccount() || this.#state.kind === 'foreign_plan') return true
    return this.#read(NEW_PLAN_KEY) !== null && this.#options.store.getState().plan !== null
  }

  /** Saves the browser plan as a new account plan. When that fails, retry() and later edits try again. */
  async uploadLocal(): Promise<void> {
    if (!this.#userId || !this.#options.store.getState().plan) return
    this.#writeNotUploaded(null)
    this.#write(NEW_PLAN_KEY, this.#userId)
    await this.#push()
  }

  /**
   * Saves pending edits of the open plan, then opens another plan of the account in this browser. Returns false
   * and leaves the open plan alone when either fails.
   */
  async switchTo(planId: string): Promise<boolean> {
    const userId = this.#userId
    if (!userId || !(await this.#readyToReplace(userId))) return false
    if (this.linkedPlanId() === planId) return true
    const before = this.#state
    this.#set({ kind: 'loading' })
    try {
      if (await this.#loadRemote(planId, userId)) {
        this.#connected = true
        return true
      }
      if (this.#userId === userId) this.#restore(before)
    } catch (error) {
      // Only the password helps in these two cases, so the dialog that asks for it opens.
      if (error instanceof SyncPaused || error instanceof GradesLockedError) this.#handle(error, userId)
      else if (this.#userId === userId) this.#restore(before)
    }
    return false
  }

  /**
   * Saves pending edits of the open plan and removes it from this browser. The next plan created here is saved as
   * a new account plan; the previous one stays in the account. Returns false and changes nothing when the edits
   * could not be saved.
   */
  async startNewPlan(): Promise<boolean> {
    const userId = this.#userId
    if (!userId || !(await this.#readyToReplace(userId))) return false
    this.#emptyBrowser(userId)
    return true
  }

  /**
   * Deletes the open plan from the account for good and opens the account's next plan, if it has one. Without one
   * the browser is left empty and the next plan created here becomes an account plan again. Fails without
   * changing anything when the open plan is no longer `planId`, e.g. because another tab switched.
   */
  async deleteCurrentPlan(planId: string): Promise<DeleteResult> {
    const userId = this.#userId
    // A push that is still running must not write to the plan, or its link, after the deletion.
    await this.#pushing
    if (!userId || this.#isLoading() || this.linkedPlanId() !== planId) return { status: 'failed' }
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    const before = this.#state
    this.#set({ kind: 'loading' })
    try {
      await this.#options.api.remove(planId)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) {
        if (this.#userId === userId) this.#restore(before)
        return { status: 'failed' }
      }
    }
    if (this.#userId !== userId) return { status: 'deleted', nextId: null }
    try {
      const next = (await this.#options.api.list()).find((summary) => summary.id !== planId)
      if (next && (await this.#loadRemote(next.id, userId, true))) {
        return { status: 'deleted', nextId: next.id }
      }
      if (this.#userId === userId) this.#emptyBrowser(userId)
    } catch (error) {
      if (this.#userId === userId) {
        // The next plan exists but didn't load; retry() or the password brings it.
        this.#options.store.replacePlan(null)
        this.#writeLink(null)
        this.#connected = false
        this.#handle(error, userId)
      }
    }
    return { status: 'deleted', nextId: null }
  }

  /** Another plan was deleted from the account, so a plan that did not fit can be uploaded now. */
  otherPlanDeleted(): void {
    if (this.#state.kind === 'no_account_plan' && this.#state.limitReached)
      this.#set({ kind: 'no_account_plan' })
  }

  /** Resolves `choose` by replacing the browser plan with the account plan. */
  async loadAccountPlan(): Promise<void> {
    const userId = this.#userId
    if (this.#state.kind !== 'choose' || !userId) return
    if (this.#read(LINK_KEY) !== this.#askedAbout) return this.resume()
    try {
      const { remote } = this.#state
      const opened = await this.#open(remote, userId)
      if (this.#userId === userId) this.#apply(remote, opened, userId)
    } catch (error) {
      this.#connected = false
      this.#handle(error, userId)
    }
  }

  /** Resolves `choose` by overwriting the account plan with the browser plan. */
  async keepBrowserPlan(): Promise<void> {
    if (this.#state.kind !== 'choose' || !this.#userId) return
    if (this.#read(LINK_KEY) !== this.#askedAbout) return this.resume()
    const { remote } = this.#state
    // An empty syncedUpdatedAt marks the browser plan as unsaved, so the push below uploads it.
    this.#writeLink({
      userId: this.#userId,
      planId: remote.id,
      revision: remote.revision,
      syncedUpdatedAt: '',
    })
    this.#set({ kind: 'saving' })
    await this.#push()
  }

  /**
   * Resolves `grades_unreadable` without the old grades: the account plan loads without them, and the next save
   * replaces the unreadable ones for good.
   */
  async discardUnreadableGrades(): Promise<void> {
    const userId = this.#userId
    if (this.#state.kind !== 'grades_unreadable' || !userId) return
    const { remote } = this.#state
    this.#connected = true
    this.#apply(remote, { plan: remote.document.plan, needsReseal: true }, userId)
    await this.#pushing
  }

  /** The account plan this browser plan is saved to, or null when signed out or not saved yet. */
  linkedPlanId(): string | null {
    const link = this.#readLink()
    return this.#userId !== null && link?.userId === this.#userId ? link.planId : null
  }

  /** Repeats what failed: connecting to the account, or saving the plan. */
  retry(): Promise<void> {
    return this.#connected ? this.#push() : this.resume()
  }

  /**
   * Pushes unsaved edits now instead of after the debounce. Returns whether the account now has everything; false
   * also for a plan that exists only in this browser.
   */
  async flush(): Promise<boolean> {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    if (this.#pushing || !this.#isSaved()) await this.#push()
    return this.#isSaved()
  }

  #isLoading(): boolean {
    return this.#state.kind === 'loading'
  }

  /** Whether the browser plan is saved and no other plan is being loaded, which would end up in its place. */
  async #readyToReplace(userId: string): Promise<boolean> {
    return !this.#isLoading() && (await this.flush()) && this.#userId === userId && !this.#isLoading()
  }

  #set(state: SyncState): void {
    this.#state = state
    if (state.kind === 'choose') this.#askedAbout = this.#read(LINK_KEY)
    for (const listener of this.#listeners) listener()
  }

  /** Back to an earlier state after a failed action, saving the edits made in the meantime. */
  #restore(state: SyncState): void {
    // An open question stays about the link it was asked for; another tab may have moved on since.
    const askedAbout = this.#askedAbout
    this.#set(state)
    this.#askedAbout = askedAbout
    this.#onStoreChange()
  }

  /** A missing key needs the password; anything else unexpected is a failed request. */
  #handle(error: unknown, userId: string): void {
    if (this.#userId !== userId || error instanceof SyncPaused) return
    this.#set(error instanceof GradesLockedError ? { kind: 'locked' } : { kind: 'error' })
  }

  #detach(): void {
    this.#unsubscribe?.()
    this.#unsubscribe = null
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    this.#userId = null
    this.#connected = false
  }

  #read(key: string): string | null {
    const unstored = this.#unstored.get(key)
    if (unstored !== undefined) return unstored
    try {
      return this.#options.storage?.getItem(key) ?? null
    } catch {
      return null
    }
  }

  #write(key: string, value: string | null): void {
    const { storage } = this.#options
    this.#unstored.delete(key)
    if (value !== null && !storage) this.#unstored.set(key, value)
    try {
      if (value === null) storage?.removeItem(key)
      else storage?.setItem(key, value)
    } catch {
      if (value !== null) this.#unstored.set(key, value)
    }
  }

  #readLink(): AccountLink | null {
    try {
      const parsed: unknown = JSON.parse(this.#read(LINK_KEY) ?? 'null')
      return isLink(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  /** Null also when the browser holds another plan by now. */
  #readNotUploaded(): NotUploaded | null {
    try {
      const record = JSON.parse(this.#read(NOT_UPLOADED_KEY) ?? 'null') as NotUploaded | null
      const { plan } = this.#options.store.getState()
      return record && typeof record.userId === 'string' && record.localPlanId === plan?.id ? record : null
    } catch {
      return null
    }
  }

  #writeNotUploaded(record: NotUploaded | null): void {
    this.#write(NOT_UPLOADED_KEY, record && JSON.stringify(record))
  }

  /** Whether the browser plan belongs to another account than `userId`. */
  #isForeign(userId: string): boolean {
    const owner = this.linkedUserId()
    return owner !== null && owner !== userId
  }

  #forgetOwner(): void {
    this.#writeLink(null)
    this.#write(NEW_PLAN_KEY, null)
    this.#writeNotUploaded(null)
  }

  #writeLink(link: AccountLink | null): void {
    // A linked plan is the new plan these records were waiting for, or the student opened another one instead.
    if (link) {
      this.#write(NEW_PLAN_KEY, null)
      this.#writeNotUploaded(null)
    }
    if (link && this.#options.store.getState().saveFailed) {
      // Storage still holds an older plan. A stored link would send that one to this account plan after a reload.
      this.#write(LINK_KEY, null)
      this.#unstored.set(LINK_KEY, JSON.stringify(link))
      return
    }
    this.#write(LINK_KEY, link && JSON.stringify(link))
  }

  #uploadsNext(): boolean {
    return this.#userId !== null && this.#read(NEW_PLAN_KEY) === this.#userId
  }

  #isSaved(): boolean {
    const { plan } = this.#options.store.getState()
    const link = this.#readLink()
    return plan === null || (link?.userId === this.#userId && !hasUnsavedEdits(plan, link))
  }

  /** Leaves the browser without a plan; the next one created here becomes a new account plan. */
  #emptyBrowser(userId: string): void {
    this.#options.store.replacePlan(null)
    this.#writeLink(null)
    this.#write(NEW_PLAN_KEY, userId)
    this.#connected = true
    this.#set({ kind: 'no_account_plan' })
  }

  /** Returns false without opening the plan when the browser plan was edited meanwhile, unless `replace`. */
  async #loadRemote(id: string, userId: string, replace = false): Promise<boolean> {
    const { store } = this.#options
    const before = store.getState().plan
    const remote = await this.#options.api.get(id)
    const opened = await this.#open(remote, userId)
    if (this.#userId !== userId) return false
    const { plan } = store.getState()
    const edited = plan !== null && (plan.id !== before?.id || plan.updatedAt !== before.updatedAt)
    if (edited && !replace) return false
    this.#apply(remote, opened, userId)
    return true
  }

  async #open(remote: StoredPlan, userId: string): Promise<OpenedDocument> {
    try {
      return await this.#options.grades.open(userId, remote.document)
    } catch (error) {
      if (this.#userId === userId && error instanceof GradesUnreadableError) {
        this.#set({ kind: 'grades_unreadable', remote })
        throw new SyncPaused()
      }
      throw error
    }
  }

  #apply(remote: StoredPlan, opened: OpenedDocument, userId: string, notice?: 'remote_newer'): void {
    const link = linkTo(remote, opened, userId)
    // The stored link goes first and comes back last, so it never belongs to another plan than the stored one. In
    // between memory has it, so the store change is recognised as already synced and not pushed back.
    this.#writeLink(null)
    this.#unstored.set(LINK_KEY, JSON.stringify(link))
    this.#options.store.replacePlan(opened.plan)
    this.#writeLink(link)
    this.#set({ kind: 'synced', savedAt: remote.updatedAt, ...(notice ? { notice } : {}) })
    if (opened.needsReseal) void this.#push()
  }

  #onStoreChange(): void {
    const state = this.#state
    const { kind } = state
    // What the state says about a plan doesn't hold for the next one.
    if (state.kind === 'no_account_plan' && (state.gone || state.limitReached) && !this.#readNotUploaded()) {
      this.#set({ kind: 'no_account_plan' })
    }
    // While locked or unreadable, saving would replace grades this device can't read.
    if (!this.#userId || kind === 'loading' || PAUSED.has(kind)) return
    const { plan } = this.#options.store.getState()
    if (!plan || this.#isSaved()) return
    if (!this.#readLink()) {
      if (!this.#uploadsNext()) {
        // Another tab that opens a plan has no link for a moment, so #save decides after the debounce.
        if (kind !== 'synced') return
      } else if (kind !== 'error') {
        void this.#push()
        return
      }
    }
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      this.#timer = null
      void this.#push()
    }, this.#options.debounceMs)
  }

  #push(): Promise<void> {
    if (this.#pushing) {
      this.#pushAgain = true
      return this.#pushing
    }
    this.#pushing = this.#runPushes().finally(() => {
      this.#pushing = null
    })
    return this.#pushing
  }

  async #runPushes(): Promise<void> {
    do {
      this.#pushAgain = false
      const userId = this.#userId
      if (!userId || PAUSED.has(this.#state.kind)) return
      if (!(await inOneTab(() => this.#save(userId)))) return
    } while (this.#pushAgain)
  }

  /** Saves the browser plan once. Returns false when a repeated attempt has to wait for the student or a retry. */
  async #save(userId: string): Promise<boolean> {
    const { store, api, grades } = this.#options
    // Another tab may have saved or edited the plan while this one waited for its turn.
    store.flush()
    store.reload()
    const { plan } = store.getState()
    const link = this.#readLink()
    if (this.#userId !== userId || !plan) return false
    if (link && link.userId !== userId) return false
    if (link && !hasUnsavedEdits(plan, link)) {
      this.#write(NEW_PLAN_KEY, null)
      if (this.#state.kind !== 'synced') this.#set({ kind: 'synced', savedAt: plan.updatedAt })
      return true
    }
    if (!link && !this.#uploadsNext()) {
      // Another tab opened a plan that storage did not take, so this one is saved nowhere any more.
      if (this.#state.kind === 'synced') this.#set({ kind: 'no_account_plan' })
      return false
    }

    /** False once the browser plan was unlinked or replaced while a request was running. */
    const stillLinked = () => {
      const current = this.#readLink()
      return link
        ? current?.planId === link.planId && current.userId === userId
        : current === null && this.#uploadsNext()
    }
    this.#set({ kind: 'saving' })
    try {
      const document = await grades.seal(userId, createGuestDocument(plan))
      if (!stillLinked()) return this.#moved(userId)
      const sentBefore = this.#sent
      this.#sent = plan
      // shortcut: a create whose answer got lost is repeated and leaves a duplicate, until the API takes a client id.
      const result: SaveResult = link
        ? await api.update(link.planId, document, link.revision)
        : { status: 'saved', plan: await api.create(document) }
      if (!stillLinked()) return this.#moved(userId)

      if (result.status === 'conflict' && link) {
        const opened = await this.#open(result.current, userId)
        if (this.#userId !== userId || !stillLinked()) return this.#moved(userId)
        // The "newer" version is this browser's own save, from another tab or a request whose answer got lost.
        if ([plan, sentBefore].some((sent) => sent && samePlan(sent, opened.plan))) {
          this.#writeLink(linkTo(result.current, opened, userId))
          this.#pushAgain = true
          return true
        }
        // The current plan, because it can have been edited since the upload started.
        if (link.resealing !== undefined && link.resealing === store.getState().plan?.updatedAt) {
          this.#apply(result.current, opened, userId, 'remote_newer')
          return true
        }
        this.#set({ kind: 'choose', remote: result.current })
        return false
      }
      if (result.status === 'conflict') return false
      this.#writeLink({
        userId,
        planId: result.plan.id,
        revision: result.plan.revision,
        syncedUpdatedAt: plan.updatedAt,
      })
      if (this.#userId === userId) this.#set({ kind: 'synced', savedAt: result.plan.updatedAt })
      return true
    } catch (error) {
      if (this.#userId !== userId) return false
      if (!stillLinked()) return this.#moved(userId)
      if (link && error instanceof ApiError && error.status === 404) {
        this.#writeLink(null)
        this.#writeNotUploaded({ userId, localPlanId: plan.id, gone: true })
        this.#set({ kind: 'no_account_plan', gone: true })
      } else if (error instanceof ApiError && error.code === 'too_many_plans') {
        this.#write(NEW_PLAN_KEY, null)
        this.#writeNotUploaded({ userId, localPlanId: plan.id })
        this.#set({ kind: 'no_account_plan', limitReached: true })
      } else {
        this.#handle(error, userId)
      }
      return false
    }
  }

  /** Another tab opened a different plan during a save, so its result no longer concerns this browser. */
  #moved(userId: string): boolean {
    if (this.#userId === userId && this.#state.kind === 'saving') {
      const plan = this.#options.store.getState().plan
      this.#set(
        plan && this.#readLink() ? { kind: 'synced', savedAt: plan.updatedAt } : { kind: 'no_account_plan' },
      )
    }
    return true
  }
}
