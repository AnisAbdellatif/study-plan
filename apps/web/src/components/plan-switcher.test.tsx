import { createPlanFromPreset } from '@study-plan/shared'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n/index.ts'
import type { DeleteResult } from '../lib/plan-sync.ts'
import { createGuestStore, GuestStoreContext, useGuestState } from '../store/guest-store.ts'
import { examplePreset } from '../test/fixtures.ts'
import { AnnouncerProvider } from './announcer.tsx'
import { PlanSwitcher } from './plan-switcher.tsx'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(async () => {}),
  linkedPlanId: 'plan-a',
  syncKind: 'synced',
  deleteCurrentPlan: vi.fn(async (): Promise<DeleteResult> => ({ status: 'deleted', nextId: null })),
  switchTo: vi.fn(async () => true),
  startNewPlan: vi.fn(async () => true),
  otherPlanDeleted: vi.fn(),
  remove: vi.fn(async () => {}),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => mocks.navigate,
}))

vi.mock('./account-sync.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./account-sync.tsx')>()),
  useAccountSync: () => ({
    user: { id: 'u1', email: 'studi@example.org', role: 'user' },
    state: { kind: 'synced', savedAt: '2026-09-13T10:00:00.000Z' },
    sessionPending: false,
    sync: {
      linkedPlanId: () => mocks.linkedPlanId,
      getState: () => ({ kind: mocks.syncKind }),
      deleteCurrentPlan: mocks.deleteCurrentPlan,
      switchTo: mocks.switchTo,
      startNewPlan: mocks.startNewPlan,
      otherPlanDeleted: mocks.otherPlanDeleted,
    },
  }),
}))

vi.mock('../lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../lib/api.ts')>()
  return {
    ...original,
    planApi: {
      ...original.planApi,
      overview: async () => ({
        plans: [
          { id: 'plan-a', name: 'Informatik', revision: 1, updatedAt: '2026-09-13T10:00:00.000Z' },
          { id: 'plan-b', name: 'Zweitstudium', revision: 1, updatedAt: '2026-09-12T10:00:00.000Z' },
        ],
        limit: 4,
      }),
      remove: mocks.remove,
    },
  }
})

function Switcher() {
  const open = useGuestState().plan
  return open ? <PlanSwitcher plan={open} /> : null
}

function renderSwitcher() {
  const plan = createPlanFromPreset(examplePreset, {
    id: 'plan-test',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
    name: 'Informatik',
  })
  window.localStorage.clear()
  const store = createGuestStore(window.localStorage)
  store.replacePlan(plan)
  render(
    <GuestStoreContext.Provider value={store}>
      <AnnouncerProvider>
        <Switcher />
      </AnnouncerProvider>
    </GuestStoreContext.Provider>,
  )
  return { store, user: userEvent.setup() }
}

beforeEach(async () => {
  await i18n.changeLanguage('de')
  mocks.linkedPlanId = 'plan-a'
  mocks.syncKind = 'synced'
  for (const mock of Object.values(mocks)) if (typeof mock !== 'string') mock.mockClear()
})

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Plan wechseln, geöffnet ist Informatik' }))
  await screen.findByRole('menuitem', { name: 'Zweitstudium löschen' })
}

describe('deleting plans from the plan switcher', () => {
  it('asks before deleting another plan and removes only that one', async () => {
    const { user, store } = renderSwitcher()
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Zweitstudium löschen' }))

    const dialog = await screen.findByRole('alertdialog', { name: '„Zweitstudium“ löschen?' })
    expect(mocks.remove).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Plan löschen' }))

    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('plan-b'))
    expect(mocks.deleteCurrentPlan).not.toHaveBeenCalled()
    expect(store.getState().plan?.name).toBe('Informatik')
    expect(mocks.otherPlanDeleted).toHaveBeenCalledOnce()
  })

  it('deletes the open plan through the sync and goes to the start page when none is left', async () => {
    const { user, store } = renderSwitcher()
    // Emptying the browser is the sync's part, see plan-sync.test.ts.
    mocks.deleteCurrentPlan.mockImplementationOnce(async () => {
      store.replacePlan(null)
      return { status: 'deleted', nextId: null }
    })
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Informatik löschen' }))

    const dialog = await screen.findByRole('alertdialog', { name: '„Informatik“ löschen?' })
    expect(dialog).toHaveTextContent('Hast du weitere Pläne im Konto, wird der nächste geöffnet.')
    await user.click(within(dialog).getByRole('button', { name: 'Plan löschen' }))

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/start' }))
    expect(mocks.deleteCurrentPlan).toHaveBeenCalledExactlyOnceWith('plan-a')
    expect(mocks.remove).not.toHaveBeenCalled()
    expect(store.getState().plan).toBeNull()
  })

  it('keeps the plan when the confirmation is cancelled', async () => {
    const { user } = renderSwitcher()
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Zweitstudium löschen' }))
    const dialog = await screen.findByRole('alertdialog', { name: '„Zweitstudium“ löschen?' })
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(mocks.remove).not.toHaveBeenCalled()
    expect(mocks.deleteCurrentPlan).not.toHaveBeenCalled()
  })
})

describe('failures in the plan switcher', () => {
  const plan = () => screen.getByRole('button', { name: 'Plan wechseln, geöffnet ist Informatik' })

  it('shows a failed switch and does not announce the other plan as opened', async () => {
    const { user } = renderSwitcher()
    mocks.switchTo.mockResolvedValueOnce(false)
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: /^Zweitstudium\s*Geändert/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Der Plan ließ sich nicht öffnen')
    expect(screen.queryByText('Zweitstudium geöffnet')).not.toBeInTheDocument()
  })

  it('leaves a conflict that came up while saving to its own dialog', async () => {
    const { user } = renderSwitcher()
    mocks.syncKind = 'choose'
    mocks.switchTo.mockResolvedValueOnce(false)
    mocks.startNewPlan.mockResolvedValueOnce(false)
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: /^Zweitstudium\s*Geändert/ }))
    await waitFor(() => expect(plan()).toBeEnabled())
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Neuer Plan' }))
    await waitFor(() => expect(plan()).toBeEnabled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('stays on the plan when starting a new one fails', async () => {
    const { user, store } = renderSwitcher()
    mocks.startNewPlan.mockResolvedValueOnce(false)
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Neuer Plan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('nicht im Konto speichern')
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(store.getState().plan?.name).toBe('Informatik')
  })

  it.each(['Zweitstudium', 'Informatik'])('shows that deleting %s failed', async (name) => {
    const { user, store } = renderSwitcher()
    mocks.remove.mockRejectedValueOnce(new Error('offline'))
    mocks.deleteCurrentPlan.mockResolvedValueOnce({ status: 'failed' })
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: `${name} löschen` }))
    await user.click(await screen.findByRole('button', { name: 'Plan löschen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Der Plan ließ sich nicht löschen')
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(store.getState().plan?.name).toBe('Informatik')
    expect(plan()).toBeInTheDocument()
  })

  it('closes the rename dialog when another plan is opened meanwhile', async () => {
    const { user, store } = renderSwitcher()
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Plan umbenennen…' }))
    expect(await screen.findByRole('dialog', { name: 'Plan umbenennen' })).toBeInTheDocument()
    act(() => {
      const current = store.getState().plan
      if (current) store.replacePlan({ ...current, id: 'plan-other', name: 'Aus dem anderen Tab' })
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(store.getState().plan?.name).toBe('Aus dem anderen Tab')
  })
})
