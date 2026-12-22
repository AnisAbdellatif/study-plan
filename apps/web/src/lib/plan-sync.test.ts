import {
  createGuestDocument,
  createPlanFromPreset,
  type GuestDocument,
  moveModule,
  planHasGrades,
  setModuleResult,
  setTargetGrade,
} from '@study-plan/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BACKUP_KEY, createGuestStore, STORAGE_KEY, type StorageLike } from '../store/guest-store.ts'
import { examplePreset as preset } from '../test/fixtures.ts'
import { ApiError, type PlanSummary, type SaveResult, type StoredPlan } from './api.ts'
import { GradeKeyring, memoryKeyStore } from './grade-keys.ts'
import { createGradeSealer } from './grade-sealer.ts'
import { LINK_KEY, NEW_PLAN_KEY, PlanSync } from './plan-sync.ts'

/** Few iterations keep the tests fast; the algorithm is the same. */
const testKeyring = () => new GradeKeyring(memoryKeyStore(), { iterations: 1000 })
const sealer = () => createGradeSealer(testKeyring())

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

let tick = 0
const nextTime = () => new Date(Date.UTC(2026, 8, 13, 10, 0, tick++)).toISOString()

const newPlan = (name = 'Browserplan', id = 'local') =>
  createPlanFromPreset(preset, {
    id,
    startTerm: { season: 'winter', year: 2026 },
    now: new Date(nextTime()),
    name,
  })

function fakeApi() {
  const plans = new Map<string, StoredPlan>()
  let sequence = 0
  let offline = false
  const summary = ({ document: _document, ...rest }: StoredPlan): PlanSummary => rest
  return {
    plans,
    setOffline(value: boolean) {
      offline = value
    },
    /** Simulates an edit saved from another device. */
    editElsewhere(id: string, change: (document: GuestDocument) => GuestDocument) {
      const current = plans.get(id)
      if (!current) throw new Error('no such plan')
      plans.set(id, {
        ...current,
        document: change(current.document),
        revision: current.revision + 1,
        updatedAt: nextTime(),
      })
    },
    async list() {
      if (offline) throw new TypeError('Failed to fetch')
      return [...plans.values()].map(summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    async get(id: string) {
      if (offline) throw new TypeError('Failed to fetch')
      const plan = plans.get(id)
      if (!plan) throw new ApiError(404, 'not_found')
      return plan
    },
    async create(document: GuestDocument) {
      if (offline) throw new TypeError('Failed to fetch')
      const stored: StoredPlan = {
        id: `plan-${++sequence}`,
        name: document.plan.name,
        revision: 1,
        updatedAt: nextTime(),
        document,
      }
      plans.set(stored.id, stored)
      return summary(stored)
    },
    async update(id: string, document: GuestDocument, revision: number): Promise<SaveResult> {
      if (offline) throw new TypeError('Failed to fetch')
      const current = plans.get(id)
      if (!current) throw new ApiError(404, 'not_found')
      if (current.revision !== revision) return { status: 'conflict', current }
      const next = {
        ...current,
        document,
        name: document.plan.name,
        revision: revision + 1,
        updatedAt: nextTime(),
      }
      plans.set(id, next)
      return { status: 'saved', plan: summary(next) }
    },
    async remove(id: string) {
      if (offline) throw new TypeError('Failed to fetch')
      if (!plans.delete(id)) throw new ApiError(404, 'not_found')
    },
  }
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

function setup() {
  const storage = memoryStorage()
  const store = createGuestStore(storage, () => new Date(nextTime()))
  const api = fakeApi()
  const sync = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
  return { storage, store, api, sync }
}

describe('PlanSync', () => {
  beforeEach(() => {
    tick = 0
  })

  it('offers to upload the browser plan to an empty account and keeps it in sync afterwards', async () => {
    const { store, api, sync, storage } = setup()
    store.replacePlan(newPlan())
    await sync.start('user-1')
    expect(sync.getState()).toEqual({ kind: 'no_account_plan' })

    await sync.uploadLocal()
    expect(sync.getState().kind).toBe('synced')
    expect(api.plans.size).toBe(1)
    expect(JSON.parse(storage.data.get(LINK_KEY) ?? '{}')).toMatchObject({
      userId: 'user-1',
      planId: 'plan-1',
      revision: 1,
    })

    store.updatePlan((plan) => moveModule(plan, 'INF-101', 's2'))
    await settle()
    expect(api.plans.get('plan-1')?.revision).toBe(2)
    expect(api.plans.get('plan-1')?.document.plan.semesters[1]?.moduleCodes).toContain('INF-101')
    expect(sync.getState().kind).toBe('synced')
  })

  it('loads the account plan on a device without a browser plan', async () => {
    const { store, api, sync } = setup()
    await api.create({ format: 'study-plan.guest', schemaVersion: 1, plan: newPlan('Kontoplan') })
    await sync.start('user-1')
    expect(store.getState().plan?.name).toBe('Kontoplan')
    expect(sync.getState().kind).toBe('synced')
    await settle()
    // Loading the account plan must not echo it back to the server.
    expect(api.plans.get('plan-1')?.revision).toBe(1)
  })

  it('asks which plan to keep when both exist, and applies either choice', async () => {
    const first = setup()
    await first.api.create({ format: 'study-plan.guest', schemaVersion: 1, plan: newPlan('Kontoplan') })
    first.store.replacePlan(newPlan('Browserplan'))
    await first.sync.start('user-1')
    expect(first.sync.getState()).toMatchObject({ kind: 'choose', remote: { name: 'Kontoplan' } })
    await first.sync.loadAccountPlan()
    expect(first.store.getState().plan?.name).toBe('Kontoplan')

    const second = setup()
    await second.api.create({ format: 'study-plan.guest', schemaVersion: 1, plan: newPlan('Kontoplan') })
    second.store.replacePlan(newPlan('Browserplan'))
    await second.sync.start('user-1')
    await second.sync.keepBrowserPlan()
    expect(second.api.plans.get('plan-1')).toMatchObject({ name: 'Browserplan', revision: 2 })
    expect(second.sync.getState().kind).toBe('synced')
  })

  it('deletes the open plan and opens the next plan of the account', async () => {
    const { store, api, sync, storage } = setup()
    await api.create({ format: 'study-plan.guest', schemaVersion: 1, plan: newPlan('Erster Plan') })
    await api.create({ format: 'study-plan.guest', schemaVersion: 1, plan: newPlan('Zweiter Plan') })
    await sync.start('user-1')
    expect(sync.linkedPlanId()).toBe('plan-2')

    expect(await sync.deleteCurrentPlan('plan-2')).toEqual({ status: 'deleted', nextId: 'plan-1' })
    expect(api.plans.has('plan-2')).toBe(false)
    expect(store.getState().plan?.name).toBe('Erster Plan')
    expect(sync.getState().kind).toBe('synced')
    expect(JSON.parse(storage.data.get(LINK_KEY) ?? '{}')).toMatchObject({ planId: 'plan-1' })
  })

  it('leaves the browser empty after the last plan and saves the next plan made here', async () => {
    const { store, api, sync, storage } = setup()
    store.replacePlan(newPlan('Einziger Plan'))
    await sync.start('user-1')
    await sync.uploadLocal()

    expect(await sync.deleteCurrentPlan('plan-1')).toEqual({ status: 'deleted', nextId: null })
    expect(api.plans.size).toBe(0)
    expect(store.getState().plan).toBeNull()
    expect(sync.getState()).toEqual({ kind: 'no_account_plan' })
    expect(storage.data.has(LINK_KEY)).toBe(false)

    store.replacePlan(newPlan('Neuer Plan'))
    await settle()
    expect([...api.plans.values()].map((plan) => plan.name)).toEqual(['Neuer Plan'])
    expect(sync.getState().kind).toBe('synced')
  })

  it('asks when another device saved while this browser has unsaved edits', async () => {
    const { store, api, sync } = setup()
    store.replacePlan(newPlan())
    await sync.start('user-1')
    await sync.uploadLocal()

    api.editElsewhere('plan-1', (document) => ({
      ...document,
      plan: { ...document.plan, name: 'Vom Laptop' },
    }))
    store.updatePlan((plan) => moveModule(plan, 'INF-101', 's3'))
    await settle()

    expect(sync.getState()).toMatchObject({ kind: 'choose', remote: { revision: 2 } })
    expect(store.getState().plan?.name).toBe('Browserplan')
    expect(api.plans.get('plan-1')?.revision).toBe(2)
    expect(sync.linkedPlanId()).toBe('plan-1')

    await sync.loadAccountPlan()
    expect(sync.getState().kind).toBe('synced')
    expect(store.getState().plan?.name).toBe('Vom Laptop')
    expect(api.plans.get('plan-1')?.revision).toBe(2)
  })

  it('picks up newer account changes when it starts again', async () => {
    const { store, api, sync } = setup()
    store.replacePlan(newPlan())
    await sync.start('user-1')
    await sync.uploadLocal()
    sync.stop()

    const restarted = new PlanSync({ store, api, grades: sealer(), storage: null, debounceMs: 0 })
    await restarted.start('user-1')
    // Signing out unlinks the plan, so a new session has to ask.
    expect(restarted.getState().kind).toBe('choose')
  })

  it('uploads offline edits on the next start when the link survived', async () => {
    const { store, api, sync, storage } = setup()
    store.replacePlan(newPlan())
    await sync.start('user-1')
    await sync.uploadLocal()

    api.setOffline(true)
    store.updatePlan((plan) => moveModule(plan, 'INF-101', 's4'))
    await settle()
    expect(sync.getState()).toEqual({ kind: 'error' })

    api.setOffline(false)
    const reloaded = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
    await reloaded.start('user-1')
    await settle()
    expect(api.plans.get('plan-1')?.revision).toBe(2)
    expect(reloaded.getState().kind).toBe('synced')
  })

  it('loads a newer account revision on start when nothing changed locally', async () => {
    const { store, api, sync, storage } = setup()
    store.replacePlan(newPlan())
    await sync.start('user-1')
    await sync.uploadLocal()
    api.editElsewhere('plan-1', (document) => ({
      ...document,
      plan: { ...document.plan, name: 'Vom Handy' },
    }))

    const reloaded = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
    await reloaded.start('user-1')
    expect(store.getState().plan?.name).toBe('Vom Handy')
  })

  it('retries after an error and forgets the link when another user signs in', async () => {
    const { store, api, sync, storage } = setup()
    store.replacePlan(newPlan())
    await sync.start('user-1')
    await sync.uploadLocal()
    api.setOffline(true)
    store.updatePlan((plan) => moveModule(plan, 'INF-101', 's5'))
    await settle()
    api.setOffline(false)
    await sync.retry()
    expect(api.plans.get('plan-1')?.revision).toBe(2)

    const other = new PlanSync({ store, api: fakeApi(), grades: sealer(), storage, debounceMs: 0 })
    await other.start('user-2')
    expect(storage.data.get(LINK_KEY)).toBeUndefined()
    // The saved plan of the first account must not be offered to the second one.
    expect(store.getState().plan).toBeNull()
    expect(other.getState()).toEqual({ kind: 'no_account_plan' })
  })
})

describe('PlanSync with several plans', () => {
  beforeEach(() => {
    tick = 0
  })

  it('saves pending edits before switching to another account plan', async () => {
    const { store, api, sync } = setup()
    store.replacePlan(newPlan('Erster Plan'))
    await sync.start('user-1')
    await sync.uploadLocal()
    const first = sync.linkedPlanId()
    const second = (await api.create(createGuestDocument(newPlan('Zweiter Plan')))).id

    store.updatePlan((plan) => ({ ...plan, name: 'Erster Plan, geändert' }))
    await sync.switchTo(second)

    expect(api.plans.get(first ?? '')?.name).toBe('Erster Plan, geändert')
    expect(store.getState().plan?.name).toBe('Zweiter Plan')
    expect(sync.linkedPlanId()).toBe(second)
    expect(sync.getState().kind).toBe('synced')
  })

  it('saves the next plan as a new account plan after startNewPlan', async () => {
    const { store, api, sync } = setup()
    store.replacePlan(newPlan('Erster Plan'))
    await sync.start('user-1')
    await sync.uploadLocal()
    const first = sync.linkedPlanId()

    await sync.startNewPlan()
    expect(sync.linkedPlanId()).toBeNull()
    store.replacePlan(null)
    store.replacePlan(newPlan('Neuer Plan'))
    await settle()

    expect(api.plans.size).toBe(2)
    expect(sync.linkedPlanId()).not.toBe(first)
    expect(api.plans.get(first ?? '')?.name).toBe('Erster Plan')
    expect(sync.getState().kind).toBe('synced')
  })

  it('reports a full account instead of a failure', async () => {
    const { store, api, sync } = setup()
    api.create = async () => {
      throw new ApiError(409, 'too_many_plans')
    }
    store.replacePlan(newPlan())
    await sync.start('user-1')
    await sync.uploadLocal()
    expect(sync.getState()).toEqual({ kind: 'no_account_plan', limitReached: true })
  })
})

describe('PlanSync with encrypted grades', () => {
  beforeEach(() => {
    tick = 0
  })

  const graded = (name = 'Browserplan') =>
    setTargetGrade(setModuleResult(newPlan(name), 'INF-101', { kind: 'graded', grade: 1.3 }), 2.0)

  /** A browser with its own storage and grade keys, talking to the shared fake account. */
  function device(api: ReturnType<typeof fakeApi>) {
    const storage = memoryStorage()
    const keyring = testKeyring()
    const store = createGuestStore(storage, () => new Date(nextTime()))
    const sync = new PlanSync({ store, api, grades: createGradeSealer(keyring), storage, debounceMs: 0 })
    return { keyring, store, sync }
  }

  const gradeOf = (store: ReturnType<typeof createGuestStore>) =>
    store.getState().plan?.modules.find((module) => module.code === 'INF-101')?.attempts[0]?.grade

  it('keeps no readable grade in the account and restores them on another device with the password', async () => {
    const api = fakeApi()
    const laptop = device(api)
    await laptop.keyring.remember('richtig-langes-passwort', 'user-1')
    laptop.store.replacePlan(graded())
    await laptop.sync.start('user-1')
    await laptop.sync.uploadLocal()

    const stored = api.plans.get('plan-1')?.document
    expect(stored?.encryptedGrades).toMatchObject({ v: 1 })
    expect(stored ? planHasGrades(stored.plan) : true).toBe(false)
    expect(stored?.plan.targetGrade).toBeUndefined()
    expect(stored?.plan.modules.find((module) => module.code === 'INF-101')?.attempts).toEqual([
      { attemptNo: 1, result: 'passed' },
    ])
    // The browser itself keeps its grades.
    expect(gradeOf(laptop.store)).toBe(1.3)

    const phone = device(api)
    await phone.sync.start('user-1')
    expect(phone.sync.getState()).toEqual({ kind: 'locked' })
    expect(phone.store.getState().plan).toBeNull()

    await phone.keyring.remember('richtig-langes-passwort', 'user-1')
    await phone.sync.resume()
    expect(phone.sync.getState().kind).toBe('synced')
    expect(gradeOf(phone.store)).toBe(1.3)
    expect(phone.store.getState().plan?.targetGrade).toBe(2.0)
  })

  it('reads grades from before a password reset with the earlier password and encrypts them again', async () => {
    const api = fakeApi()
    const laptop = device(api)
    await laptop.keyring.remember('altes-passwort-123', 'user-1')
    laptop.store.replacePlan(graded())
    await laptop.sync.start('user-1')
    await laptop.sync.uploadLocal()
    const before = api.plans.get('plan-1')?.document.encryptedGrades

    const phone = device(api)
    await phone.keyring.remember('neues-passwort-456', 'user-1')
    await phone.sync.start('user-1')
    expect(phone.sync.getState()).toMatchObject({ kind: 'grades_unreadable', remote: { id: 'plan-1' } })

    await phone.keyring.rememberPrevious('falsches-passwort', 'user-1')
    await phone.sync.resume()
    expect(phone.sync.getState().kind).toBe('grades_unreadable')

    await phone.keyring.rememberPrevious('altes-passwort-123', 'user-1')
    await phone.sync.resume()
    await settle()
    expect(gradeOf(phone.store)).toBe(1.3)
    // Saved again with the new password's key.
    const after = api.plans.get('plan-1')
    expect(after?.revision).toBe(2)
    expect(after?.document.encryptedGrades).not.toEqual(before)

    const tablet = device(api)
    await tablet.keyring.remember('neues-passwort-456', 'user-1')
    await tablet.sync.start('user-1')
    expect(gradeOf(tablet.store)).toBe(1.3)
  })

  it('encrypts the newer version again when a conflict brings one with an old key', async () => {
    const api = fakeApi()
    const laptop = device(api)
    await laptop.keyring.remember('altes-passwort-123', 'user-1')
    laptop.store.replacePlan(graded())
    await laptop.sync.start('user-1')
    await laptop.sync.uploadLocal()
    const oldGrades = api.plans.get('plan-1')?.document.encryptedGrades
    await laptop.keyring.remember('neues-passwort-456', 'user-1')

    api.editElsewhere('plan-1', (document) => ({
      ...document,
      plan: { ...document.plan, name: 'Vom Handy', updatedAt: nextTime() },
    }))
    laptop.store.updatePlan((plan) => moveModule(plan, 'INF-101', 's3'))
    await vi.waitFor(() => expect(laptop.sync.getState().kind).toBe('choose'))
    await laptop.sync.loadAccountPlan()
    await vi.waitFor(() => expect(laptop.sync.getState().kind).toBe('synced'))
    expect(laptop.store.getState().plan?.name).toBe('Vom Handy')
    expect(api.plans.get('plan-1')?.revision).toBe(3)
    expect(api.plans.get('plan-1')?.document.encryptedGrades).not.toEqual(oldGrades)
  })

  it('uploads nothing while the grades are unreadable', async () => {
    const api = fakeApi()
    const laptop = device(api)
    await laptop.keyring.remember('altes-passwort-123', 'user-1')
    laptop.store.replacePlan(graded())
    await laptop.sync.start('user-1')
    await laptop.sync.uploadLocal()

    const phone = device(api)
    await phone.keyring.remember('neues-passwort-456', 'user-1')
    await phone.sync.start('user-1')
    phone.store.replacePlan(newPlan('Auf dem Handy'))
    await phone.sync.uploadLocal()
    expect(await phone.sync.flush()).toBe(false)
    expect(api.plans.size).toBe(1)
    expect(api.plans.get('plan-1')?.revision).toBe(1)
  })

  it('goes on without grades that no password reads any more', async () => {
    const api = fakeApi()
    const laptop = device(api)
    await laptop.keyring.remember('vergessenes-passwort', 'user-1')
    laptop.store.replacePlan(graded())
    await laptop.sync.start('user-1')
    await laptop.sync.uploadLocal()

    const phone = device(api)
    await phone.keyring.remember('neues-passwort-456', 'user-1')
    await phone.sync.start('user-1')
    await phone.sync.discardUnreadableGrades()

    expect(phone.sync.getState().kind).toBe('synced')
    expect(phone.store.getState().plan?.name).toBe('Browserplan')
    expect(gradeOf(phone.store)).toBeUndefined()
    expect(api.plans.get('plan-1')).toMatchObject({ revision: 2 })
    expect(api.plans.get('plan-1')?.document.encryptedGrades).toBeUndefined()
  })

  it('encrypts grades that an older account copy still holds in plain text', async () => {
    const api = fakeApi()
    await api.create(createGuestDocument(graded('Altbestand')))
    const laptop = device(api)
    await laptop.keyring.remember('richtig-langes-passwort', 'user-1')
    await laptop.sync.start('user-1')
    await settle()

    expect(gradeOf(laptop.store)).toBe(1.3)
    const stored = api.plans.get('plan-1')?.document
    expect(stored?.encryptedGrades).toBeDefined()
    expect(stored ? planHasGrades(stored.plan) : true).toBe(false)
  })

  it('loads a newer version without asking when only the encryption was outdated', async () => {
    const api = fakeApi()
    await api.create(createGuestDocument(graded('Altbestand')))
    const update = api.update
    api.update = async (...args) => {
      api.update = update
      api.editElsewhere('plan-1', (document) => ({
        ...document,
        plan: { ...document.plan, name: 'Vom Handy', updatedAt: nextTime() },
      }))
      return update(...args)
    }
    const laptop = device(api)
    await laptop.keyring.remember('richtig-langes-passwort', 'user-1')
    await laptop.sync.start('user-1')

    await vi.waitFor(() => expect(api.plans.get('plan-1')?.revision).toBe(3))
    expect(laptop.store.getState().plan?.name).toBe('Vom Handy')
    const stored = api.plans.get('plan-1')?.document
    expect(stored ? planHasGrades(stored.plan) : true).toBe(false)
  })

  it('asks when the plan was edited while its new encryption ran into a newer version', async () => {
    const api = fakeApi()
    await api.create(createGuestDocument(graded('Altbestand')))
    const laptop = device(api)
    const update = api.update
    api.update = async (...args) => {
      api.update = update
      api.editElsewhere('plan-1', (document) => ({
        ...document,
        plan: { ...document.plan, name: 'Vom Handy', updatedAt: nextTime() },
      }))
      laptop.store.updatePlan((plan) => ({ ...plan, name: 'Gerade bearbeitet' }))
      return update(...args)
    }
    await laptop.keyring.remember('richtig-langes-passwort', 'user-1')
    await laptop.sync.start('user-1')

    await vi.waitFor(() => expect(laptop.sync.getState().kind).toBe('choose'))
    expect(laptop.store.getState().plan?.name).toBe('Gerade bearbeitet')
  })
})

describe('PlanSync never loses edits', () => {
  beforeEach(() => {
    tick = 0
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const rename = (name: string) => (plan: ReturnType<typeof newPlan>) => ({ ...plan, name })
  const linkOf = (storage: ReturnType<typeof memoryStorage>) =>
    JSON.parse(storage.data.get(LINK_KEY) ?? 'null') as { planId: string } | null

  /** An account with a second plan, and the first one open in this browser. */
  async function linked() {
    const all = setup()
    const other = (await all.api.create(createGuestDocument(newPlan('Zweiter Plan')))).id
    all.store.replacePlan(newPlan('Offener Plan'))
    await all.sync.start('user-1')
    await all.sync.keepBrowserPlan()
    all.api.plans.set('plan-x', {
      ...(all.api.plans.get(other) as StoredPlan),
      id: 'plan-x',
      document: createGuestDocument(newPlan('Anderer Plan')),
    })
    return { ...all, open: other, other: 'plan-x' }
  }

  it('does not switch, start over or delete while the edits cannot be saved', async () => {
    const { api, store, sync, open, other } = await linked()
    store.updatePlan(rename('Ungesichert'))
    api.setOffline(true)

    expect(await sync.switchTo(other)).toBe(false)
    expect(await sync.startNewPlan()).toBe(false)
    expect(await sync.deleteCurrentPlan(open)).toEqual({ status: 'failed' })
    expect(store.getState().plan?.name).toBe('Ungesichert')
    expect(sync.linkedPlanId()).toBe(open)

    api.setOffline(false)
    await sync.retry()
    expect(api.plans.get(open)?.name).toBe('Ungesichert')
    expect(sync.getState().kind).toBe('synced')
  })

  it('stays on the open plan when the other one does not load', async () => {
    const { store, sync, open } = await linked()
    expect(await sync.switchTo('missing')).toBe(false)
    expect(sync.getState().kind).toBe('synced')
    expect(sync.linkedPlanId()).toBe(open)
    expect(store.getState().plan?.name).toBe('Offener Plan')
  })

  it('saves edits made while a deletion was failing', async () => {
    const { api, store, sync, open } = await linked()
    api.remove = async () => {
      store.updatePlan(rename('Währenddessen'))
      throw new ApiError(500, 'unknown')
    }
    expect(await sync.deleteCurrentPlan(open)).toEqual({ status: 'failed' })
    await settle()
    expect(api.plans.get(open)?.name).toBe('Währenddessen')
  })

  it('does not delete the open plan when the dialog was about another one', async () => {
    const { api, sync, open, other } = await linked()
    expect(await sync.deleteCurrentPlan(other)).toEqual({ status: 'failed' })
    expect([...api.plans.keys()].sort()).toEqual([open, other].sort())
  })

  it('does not bring a deleted plan back when a save was still running', async () => {
    const { api, storage, store, sync, open, other } = await linked()
    const update = api.update
    api.update = async (...args) => {
      const result = await update(...args)
      await settle()
      return result
    }
    store.updatePlan(rename('Wird gelöscht'))
    const saving = sync.retry()
    expect(await sync.deleteCurrentPlan(open)).toEqual({ status: 'deleted', nextId: other })
    await saving
    expect(linkOf(storage)?.planId).toBe(other)
    expect(store.getState().plan?.name).toBe('Anderer Plan')
  })

  it('ignores the result of a save once another tab opened a different plan', async () => {
    const { api, storage, store, sync, open } = await linked()
    const update = api.update
    api.update = async (...args) => {
      const result = await update(...args)
      storage.setItem(LINK_KEY, JSON.stringify({ ...linkOf(storage), planId: 'plan-x' }))
      return result
    }
    store.updatePlan(rename('Neu'))
    await sync.retry()
    expect(api.plans.get(open)?.name).toBe('Neu')
    expect(linkOf(storage)?.planId).toBe('plan-x')
  })

  it('uploads edits made during the first upload', async () => {
    const { api, store, sync } = setup()
    store.replacePlan(newPlan())
    await sync.start('user-1')
    const create = api.create
    api.create = async (document) => {
      store.updatePlan(rename('Während des Hochladens'))
      return create(document)
    }
    await sync.uploadLocal()
    await settle()
    expect(api.plans.get('plan-1')?.name).toBe('Während des Hochladens')
    expect(api.plans.size).toBe(1)
  })

  it('does not overwrite a plan made while the account plan was loading', async () => {
    const { api, store, sync } = setup()
    await api.create(createGuestDocument(newPlan('Kontoplan')))
    const get = api.get
    api.get = async (id) => {
      if (!store.getState().plan) store.replacePlan(newPlan('Gerade angelegt'))
      return get(id)
    }
    await sync.start('user-1')
    expect(store.getState().plan?.name).toBe('Gerade angelegt')
    expect(sync.getState().kind).toBe('choose')
  })

  it('repeats a failed first upload and a failed start', async () => {
    const { api, store, sync } = setup()
    store.replacePlan(newPlan())
    api.setOffline(true)
    await sync.start('user-1')
    expect(sync.getState()).toEqual({ kind: 'error' })
    api.setOffline(false)
    await sync.retry()
    expect(sync.getState()).toEqual({ kind: 'no_account_plan' })

    api.setOffline(true)
    await sync.uploadLocal()
    expect(sync.getState()).toEqual({ kind: 'error' })
    api.setOffline(false)
    await sync.retry()
    expect(sync.getState().kind).toBe('synced')
    expect(api.plans.size).toBe(1)
  })

  it('keeps saving when browser storage is blocked', async () => {
    const api = fakeApi()
    const store = createGuestStore(null, () => new Date(nextTime()))
    const sync = new PlanSync({ store, api, grades: sealer(), storage: null, debounceMs: 0 })
    store.replacePlan(newPlan())
    await sync.start('user-1')
    await sync.uploadLocal()
    store.updatePlan(rename('Zweite Fassung'))
    await settle()
    expect(api.plans.get('plan-1')?.name).toBe('Zweite Fassung')
  })

  it('stores no link to a plan that did not fit into browser storage', async () => {
    const { api, storage, store, sync, open, other } = await linked()
    const setItem = storage.setItem
    storage.setItem = (key, value) => {
      if (key === STORAGE_KEY) throw new Error('QuotaExceededError')
      setItem(key, value)
    }
    expect(await sync.switchTo(other)).toBe(true)
    expect(store.getState().plan?.name).toBe('Anderer Plan')
    expect(linkOf(storage)).toBeNull()
    store.updatePlan(rename('Anderer Plan, geändert'))
    await settle()
    expect(api.plans.get(other)?.name).toBe('Anderer Plan, geändert')

    // After a reload the first plan is still the stored one and must not end up in the other account plan.
    storage.setItem = setItem
    const reloadedStore = createGuestStore(storage, () => new Date(nextTime()))
    const reloaded = new PlanSync({ store: reloadedStore, api, grades: sealer(), storage, debounceMs: 0 })
    await reloaded.start('user-1')
    await settle()
    expect(reloaded.getState().kind).toBe('choose')
    expect(api.plans.get(other)?.name).toBe('Anderer Plan, geändert')
    expect(api.plans.get(open)?.name).toBe('Offener Plan')
  })

  it('remembers across a reload that the next plan is a new one', async () => {
    const { api, storage, sync, open } = await linked()
    expect(await sync.startNewPlan()).toBe(true)

    const store = createGuestStore(storage, () => new Date(nextTime()))
    const reloaded = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
    await reloaded.start('user-1')
    expect(reloaded.getState()).toEqual({ kind: 'no_account_plan' })
    expect(store.getState().plan).toBeNull()

    store.replacePlan(newPlan('Neuer Plan'))
    await settle()
    expect(api.plans.size).toBe(3)
    expect(api.plans.get(open)?.name).toBe('Offener Plan')
    expect(storage.data.has(NEW_PLAN_KEY)).toBe(false)
  })

  it('opens a saved plan instead of a new one', async () => {
    const { store, sync, open } = await linked()
    await sync.startNewPlan()
    expect(await sync.switchTo(open)).toBe(true)
    expect(store.getState().plan?.name).toBe('Offener Plan')
  })

  it('keeps a plan that was deleted on another device and lets it be uploaded again', async () => {
    const { api, store, sync, open } = await linked()
    api.plans.delete(open)
    store.updatePlan(rename('Noch hier'))
    await settle()
    expect(sync.getState()).toEqual({ kind: 'no_account_plan', gone: true })
    expect(store.getState().plan?.name).toBe('Noch hier')

    await sync.uploadLocal()
    expect(sync.getState().kind).toBe('synced')
    expect([...api.plans.values()].map((plan) => plan.name)).toContain('Noch hier')
  })

  it('keeps edits when its own save is mistaken for a newer version', async () => {
    const { api, store, sync, open } = await linked()
    const update = api.update
    api.update = async (...args) => {
      await update(...args)
      api.update = update
      throw new TypeError('The answer got lost')
    }
    store.updatePlan(rename('Erste Änderung'))
    await settle()
    store.updatePlan(rename('Zweite Änderung'))
    await settle()
    expect(store.getState().plan?.name).toBe('Zweite Änderung')
    expect(api.plans.get(open)?.name).toBe('Zweite Änderung')
    expect(sync.getState()).toMatchObject({ kind: 'synced' })
    expect(sync.getState()).not.toHaveProperty('notice')
  })

  it('asks again when another device saves once more, also after a reload, until the edits are saved', async () => {
    const { api, storage, store, sync, open, other } = await linked()
    const saveElsewhere = () =>
      api.editElsewhere(open, (document) => ({
        ...document,
        plan: { ...document.plan, name: 'Vom Handy', updatedAt: nextTime() },
      }))
    saveElsewhere()
    store.updatePlan(rename('Offline bearbeitet'))
    await settle()
    expect(sync.getState().kind).toBe('choose')
    expect(await sync.flush()).toBe(false)
    expect(await sync.switchTo(other)).toBe(false)
    expect(await sync.startNewPlan()).toBe(false)

    saveElsewhere()
    await sync.keepBrowserPlan()
    const latest = api.plans.get(open)?.revision
    expect(sync.getState()).toMatchObject({ kind: 'choose', remote: { revision: latest } })

    const reloadedStore = createGuestStore(storage, () => new Date(nextTime()))
    const reloaded = new PlanSync({ store: reloadedStore, api, grades: sealer(), storage, debounceMs: 0 })
    await reloaded.start('user-1')
    expect(reloaded.getState()).toMatchObject({ kind: 'choose', remote: { id: open, revision: latest } })
    expect(reloadedStore.getState().plan?.name).toBe('Offline bearbeitet')

    await reloaded.keepBrowserPlan()
    expect(reloaded.getState().kind).toBe('synced')
    expect(api.plans.get(open)?.name).toBe('Offline bearbeitet')
  })

  it.each(['keepBrowserPlan', 'loadAccountPlan'] as const)(
    'ignores a conflict that another tab answered before opening another plan (%s)',
    async (answer) => {
      const { api, storage, store, sync, open, other } = await linked()
      const secondStore = createGuestStore(storage, () => new Date(nextTime()))
      const second = new PlanSync({ store: secondStore, api, grades: sealer(), storage, debounceMs: 0 })
      await second.start('user-1')
      api.editElsewhere(open, (document) => ({
        ...document,
        plan: { ...document.plan, name: 'Vom Handy', updatedAt: nextTime() },
      }))
      store.updatePlan(rename('Offline bearbeitet'))
      await settle()
      secondStore.reload()
      await settle()
      expect(sync.getState().kind).toBe('choose')
      expect(second.getState().kind).toBe('choose')

      await sync.loadAccountPlan()
      expect(await sync.switchTo(other)).toBe(true)
      secondStore.reload()
      await second[answer]()

      expect(api.plans.get(open)?.document.plan.name).toBe('Vom Handy')
      expect(second.getState().kind).toBe('synced')
      expect(second.linkedPlanId()).toBe(other)
      expect(secondStore.getState().plan?.name).toBe('Anderer Plan')
    },
  )

  it('does not write a plan over the one of an answered conflict after switching failed', async () => {
    const { api, storage, store, sync, open, other } = await linked()
    const secondStore = createGuestStore(storage, () => new Date(nextTime()))
    const second = new PlanSync({ store: secondStore, api, grades: sealer(), storage, debounceMs: 0 })
    await second.start('user-1')
    api.editElsewhere(open, (document) => ({
      ...document,
      plan: { ...document.plan, name: 'Vom Handy', updatedAt: nextTime() },
    }))
    store.updatePlan(rename('Offline bearbeitet'))
    await settle()
    secondStore.reload()
    await settle()
    expect(second.getState().kind).toBe('choose')

    await sync.loadAccountPlan()
    expect(await sync.switchTo(other)).toBe(true)
    secondStore.reload()
    expect(await second.switchTo('missing')).toBe(false)
    expect(second.getState().kind).toBe('choose')
    await second.keepBrowserPlan()

    expect(api.plans.get(open)?.document.plan.name).toBe('Vom Handy')
    expect(second.linkedPlanId()).toBe(other)
  })

  it('stays saved while another tab opens a plan', async () => {
    const { api, storage, store, sync, other } = await linked()
    const secondStore = createGuestStore(storage, () => new Date(nextTime()))
    const second = new PlanSync({ store: secondStore, api, grades: sealer(), storage, debounceMs: 0 })
    await second.start('user-1')
    const states: string[] = []
    second.subscribe(() => states.push(second.getState().kind))
    // The storage event for the plan arrives before the new link is written.
    const setItem = storage.setItem
    storage.setItem = (key, value) => {
      setItem(key, value)
      if (key === STORAGE_KEY) secondStore.reload()
    }
    expect(await sync.switchTo(other)).toBe(true)
    await settle()
    expect(store.getState().plan?.name).toBe('Anderer Plan')
    expect(secondStore.getState().plan?.name).toBe('Anderer Plan')
    expect(second.getState().kind).toBe('synced')
    expect(states).not.toContain('no_account_plan')
  })

  it('lets a plan be replaced that the account did not take, but not one it has or still gets', async () => {
    const { api, store, sync } = await linked()
    expect(sync.mustSaveFirst()).toBe(true)
    await sync.startNewPlan()
    expect(sync.mustSaveFirst()).toBe(false)
    api.setOffline(true)
    store.replacePlan(newPlan('Kein Platz'))
    await settle()
    expect(sync.mustSaveFirst()).toBe(true)

    api.setOffline(false)
    api.create = async () => {
      throw new ApiError(409, 'too_many_plans')
    }
    await sync.retry()
    expect(sync.getState()).toEqual({ kind: 'no_account_plan', limitReached: true })
    expect(sync.mustSaveFirst()).toBe(false)
    store.replacePlan(newPlan('Aus der Datei', 'local-2'))
    expect(sync.getState()).toEqual({ kind: 'no_account_plan' })
    expect(sync.linkedUserId()).toBeNull()
  })

  it('says that a plan is saved nowhere once another tab unlinked it', async () => {
    const { storage, store, sync } = await linked()
    expect(sync.isInAccount()).toBe(true)
    storage.removeItem(LINK_KEY)
    store.updatePlan(rename('Ungesichert'))
    await settle()
    expect(sync.getState().kind).toBe('no_account_plan')
    expect(sync.isInAccount()).toBe(false)
    expect(store.getState().plan?.name).toBe('Ungesichert')
  })

  it('keeps asking when deleting the plan of an open conflict fails', async () => {
    const { api, store, sync, open, other } = await linked()
    api.editElsewhere(open, (document) => ({ ...document, plan: { ...document.plan, name: 'Vom Handy' } }))
    store.updatePlan(rename('Offline bearbeitet'))
    await settle()
    api.setOffline(true)
    expect(await sync.deleteCurrentPlan(open)).toEqual({ status: 'failed' })
    expect(sync.getState().kind).toBe('choose')
    api.setOffline(false)
    expect(await sync.deleteCurrentPlan(open)).toEqual({ status: 'deleted', nextId: other })
  })

  it('keeps saving after a second plan was opened while the first was still loading', async () => {
    const { api, store, sync, open, other } = await linked()
    const third = (await api.create(createGuestDocument(newPlan('Dritter Plan')))).id
    const get = api.get
    api.get = async (id) => {
      await new Promise((resolve) => setTimeout(resolve, id === other ? 5 : 20))
      return get(id)
    }
    const first = sync.switchTo(other)
    await new Promise((resolve) => setTimeout(resolve, 1))
    expect(sync.getState().kind).toBe('loading')
    const actions = await Promise.all([
      sync.switchTo(third),
      sync.startNewPlan(),
      sync.deleteCurrentPlan(open),
    ])
    expect(actions).toEqual([false, false, { status: 'failed' }])
    expect(await first).toBe(true)
    expect(api.plans.has(open)).toBe(true)

    store.updatePlan(rename('Weiter bearbeitet'))
    await settle()
    expect(api.plans.get(other)?.name).toBe('Weiter bearbeitet')
    expect(sync.getState().kind).toBe('synced')
  })

  it('does not save another tab’s plan into the open one when storage is full', async () => {
    const { api, storage, store, sync, open, other } = await linked()
    const setItem = storage.setItem
    storage.setItem = (key, value) => {
      if (key === STORAGE_KEY) throw new Error('QuotaExceededError')
      setItem(key, value)
    }
    expect(await sync.switchTo(other)).toBe(true)

    // The other tab still has the first plan, edits it, and the storage event arrives here.
    storage.setItem = setItem
    const secondStore = createGuestStore(storage, () => new Date(nextTime()))
    secondStore.updatePlan(rename('Offener Plan, geändert'))
    store.reload()
    await settle()
    expect(store.getState().plan?.name).toBe('Anderer Plan')
    expect(api.plans.get(other)?.document.plan.name).toBe('Anderer Plan')
    expect(api.plans.get(open)?.name).toBe('Offener Plan')
  })

  it('still offers the upload after a reload when the plan was deleted elsewhere', async () => {
    const { api, storage, store, open } = await linked()
    api.plans.delete(open)
    store.updatePlan(rename('Noch hier'))
    await settle()

    const reload = async () => {
      const next = createGuestStore(storage, () => new Date(nextTime()))
      const reloaded = new PlanSync({ store: next, api, grades: sealer(), storage, debounceMs: 0 })
      await reloaded.start('user-1')
      return { store: next, sync: reloaded }
    }
    await reload()
    const reloaded = await reload()
    expect(reloaded.sync.getState()).toEqual({ kind: 'no_account_plan', gone: true })

    // The next plan made here was never in the account.
    reloaded.store.replacePlan(newPlan('Neuer Plan', 'local-2'))
    expect(reloaded.sync.getState()).toEqual({ kind: 'no_account_plan' })
    reloaded.store.replacePlan({ ...newPlan(), name: 'Noch hier' })

    const again = await reload()
    expect(again.sync.getState()).toEqual({ kind: 'no_account_plan', gone: true })
    await again.sync.uploadLocal()
    expect(again.sync.getState().kind).toBe('synced')
    const names = [...api.plans.values()].map(({ document }) => document.plan.name)
    expect(names.sort()).toEqual(['Anderer Plan', 'Noch hier'])
    expect([...storage.data.keys()].sort()).toEqual([LINK_KEY, STORAGE_KEY].sort())
  })

  it('still offers the upload after a reload when the account was full', async () => {
    const { api, storage, store, sync, open } = await linked()
    await sync.startNewPlan()
    const create = api.create
    api.create = async () => {
      throw new ApiError(409, 'too_many_plans')
    }
    store.replacePlan(newPlan('Kein Platz'))
    await settle()
    expect(sync.getState()).toEqual({ kind: 'no_account_plan', limitReached: true })
    sync.otherPlanDeleted()
    expect(sync.getState()).toEqual({ kind: 'no_account_plan' })

    api.create = create
    const reloaded = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
    await reloaded.start('user-1')
    expect(reloaded.getState()).toEqual({ kind: 'no_account_plan' })
    await reloaded.uploadLocal()
    expect(api.plans.size).toBe(3)
    expect(api.plans.get(open)?.name).toBe('Offener Plan')
  })

  it('saves an edit once when two tabs are open', async () => {
    let queue: Promise<unknown> = Promise.resolve()
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, run: () => Promise<unknown>) => {
          const turn = queue.then(run)
          queue = turn
          return turn
        },
      },
    })
    const { api, storage, store, sync, open } = await linked()
    const secondStore = createGuestStore(storage, () => new Date(nextTime()))
    const second = new PlanSync({ store: secondStore, api, grades: sealer(), storage, debounceMs: 0 })
    await second.start('user-1')
    // Slow enough that the other tab's turn comes before the answer.
    const answer = api.update
    const update = vi.spyOn(api, 'update').mockImplementation(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return answer(...args)
    })

    store.updatePlan(rename('Aus Tab A'))
    // What the storage event does in the other tab.
    secondStore.reload()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(update).toHaveBeenCalledTimes(1)
    expect(second.getState()).not.toHaveProperty('notice')
    expect(api.plans.get(open)?.name).toBe('Aus Tab A')
    expect(sync.getState().kind).toBe('synced')
  })
})

describe('PlanSync and other accounts', () => {
  beforeEach(() => {
    tick = 0
  })

  async function leftBehind({ unsaved }: { unsaved: boolean }) {
    const { api, storage, store, sync } = setup()
    store.replacePlan(newPlan('Plan von A'))
    await sync.start('user-a')
    await sync.uploadLocal()
    if (unsaved) {
      api.setOffline(true)
      store.updatePlan((plan) => ({ ...plan, name: 'Ungesichert von A' }))
      await settle()
    }
    return { api, storage, store, sync }
  }

  it('asks before giving up unsaved edits of another account and uploads nothing until then', async () => {
    const { storage, store } = await leftBehind({ unsaved: true })
    const api = fakeApi()
    const sync = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
    await sync.start('user-b')
    expect(sync.getState()).toEqual({ kind: 'foreign_plan' })
    expect(sync.mustSaveFirst()).toBe(true)
    store.updatePlan((plan) => plan)
    await sync.uploadLocal()
    await settle()
    expect(api.plans.size).toBe(0)

    storage.data.set(BACKUP_KEY, 'raw')
    await sync.discardForeignPlan()
    expect(sync.getState()).toEqual({ kind: 'no_account_plan' })
    expect(store.getState().plan).toBeNull()
    expect(storage.data.size).toBe(0)
  })

  it('removes a saved plan when the session ends, and keeps unsaved edits for the next sign-in', async () => {
    const saved = await leftBehind({ unsaved: false })
    saved.sync.endSession()
    expect(saved.store.getState().plan).toBeNull()
    expect(saved.storage.data.has(LINK_KEY)).toBe(false)

    const unsaved = await leftBehind({ unsaved: true })
    unsaved.sync.endSession()
    expect(unsaved.sync.getState()).toEqual({ kind: 'session_ended' })
    expect(unsaved.store.getState().plan?.name).toBe('Ungesichert von A')
    expect(unsaved.sync.linkedUserId()).toBe('user-a')
  })

  it('does not save a plan made after the session ended over the account plan', async () => {
    const { api, storage, store, sync } = await leftBehind({ unsaved: true })
    api.setOffline(false)
    sync.endSession()
    store.updatePlan((plan) => ({ ...plan, name: 'Weiter bearbeitet' }))
    expect(sync.getState()).toEqual({ kind: 'session_ended' })
    store.replacePlan(null)
    expect(sync.getState()).toEqual({ kind: 'signed_out' })
    store.replacePlan(newPlan('Neuer Plan', 'local-2'))

    const next = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
    await next.start('user-a')
    await settle()
    expect(api.plans.get('plan-1')?.name).toBe('Plan von A')
    expect(next.getState()).toMatchObject({ kind: 'choose', remote: { name: 'Plan von A' } })
  })

  it('does not unlink the plan another tab opened after the session ended here', async () => {
    const { storage, store, sync } = await leftBehind({ unsaved: true })
    sync.endSession()
    const link = JSON.stringify({ userId: 'user-a', planId: 'plan-2', revision: 1, syncedUpdatedAt: '' })
    storage.data.set(LINK_KEY, link)
    store.replacePlan(newPlan('Aus dem anderen Tab', 'local-2'))
    expect(sync.getState()).toEqual({ kind: 'signed_out' })
    expect(storage.data.get(LINK_KEY)).toBe(link)
  })

  /** A's account has a plan, and a second one was made here whose first upload failed. */
  async function neverUploaded() {
    const all = await leftBehind({ unsaved: false })
    await all.sync.startNewPlan()
    all.api.setOffline(true)
    all.store.replacePlan(newPlan('Neuer Plan von A', 'local-2'))
    await settle()
    expect(all.sync.getState()).toEqual({ kind: 'error' })
    return all
  }

  it('uploads a new plan as a new one when the session ended before its first upload', async () => {
    const { api, storage, store, sync } = await neverUploaded()
    sync.endSession()
    expect(sync.getState()).toEqual({ kind: 'session_ended' })
    // A reload while signed out changes nothing.
    new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 }).endSession()

    api.setOffline(false)
    const next = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
    await next.start('user-a')
    expect(next.getState().kind).toBe('synced')
    expect([...api.plans.values()].map((plan) => plan.name)).toEqual(['Plan von A', 'Neuer Plan von A'])
  })

  it.each([false, true])(
    'hides a plan that was never uploaded from the next account (session ended: %s)',
    async (ended) => {
      const { storage, store, sync } = await neverUploaded()
      if (ended) sync.endSession()
      const api = fakeApi()
      const next = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
      expect(next.linkedUserId()).toBe('user-a')
      await next.start('user-b')
      expect(next.getState()).toEqual({ kind: 'foreign_plan' })
      expect(api.plans.size).toBe(0)

      await next.discardForeignPlan()
      expect(next.getState()).toEqual({ kind: 'no_account_plan' })
      expect(storage.data.size).toBe(0)
    },
  )

  it('hides a plan that was deleted from its account from the next account', async () => {
    const { api, storage, store, sync } = await leftBehind({ unsaved: false })
    api.plans.clear()
    store.updatePlan((plan) => ({ ...plan, name: 'Nur noch hier' }))
    await settle()
    sync.endSession()
    expect(sync.getState()).toEqual({ kind: 'session_ended' })

    const next = new PlanSync({ store, api: fakeApi(), grades: sealer(), storage, debounceMs: 0 })
    await next.start('user-b')
    expect(next.getState()).toEqual({ kind: 'foreign_plan' })
  })

  it('remembers whose unreadable copy is left after the session ended', async () => {
    const { api, storage, store, sync } = await leftBehind({ unsaved: false })
    storage.data.set(BACKUP_KEY, 'raw')
    sync.endSession()
    expect(store.getState().plan).toBeNull()
    // Signed out: a reload, and a plan that belongs to nobody.
    new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 }).endSession()
    store.replacePlan(newPlan('Ohne Konto', 'local-2'))

    const other = new PlanSync({ store, api: fakeApi(), grades: sealer(), storage, debounceMs: 0 })
    await other.start('user-b')
    expect(other.getState()).toEqual({ kind: 'foreign_plan' })
    other.endSession()
    expect(store.unreadableCopy()).toBe('raw')

    const owner = new PlanSync({ store, api, grades: sealer(), storage, debounceMs: 0 })
    await owner.start('user-a')
    expect(owner.getState().kind).toBe('choose')

    await other.start('user-b')
    expect(other.getState()).toEqual({ kind: 'foreign_plan' })
    await other.discardForeignPlan()
    expect(store.unreadableCopy()).toBeNull()
    expect(store.getState().plan?.name).toBe('Ohne Konto')
    expect([...storage.data.keys()]).toEqual([STORAGE_KEY])
  })
})
