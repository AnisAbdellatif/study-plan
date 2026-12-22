import { createGuestDocument, createPlanFromPreset, type Plan, setModuleResult } from '@study-plan/shared'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type StoredPlan } from '../lib/api.ts'
import { appGradeKeyring } from '../lib/app-grade-keyring.ts'
import { GradeKeyring, memoryKeyStore } from '../lib/grade-keys.ts'
import { createGradeSealer } from '../lib/grade-sealer.ts'
import { LINK_KEY } from '../lib/plan-sync.ts'
import { createAppRouter } from '../router.tsx'
import { createGuestStore, GuestStoreContext, STORAGE_KEY } from '../store/guest-store.ts'
import { examplePreset } from '../test/fixtures.ts'

const mocks = vi.hoisted(() => ({
  userId: 'u1' as string | null,
  sessionError: null as unknown,
  refetch: vi.fn(async () => {}),
  signIn: vi.fn(async (): Promise<unknown> => ({ data: {}, error: null })),
  signOut: vi.fn(async (): Promise<unknown> => ({ data: {}, error: null })),
  plans: new Map<string, unknown>(),
}))

vi.mock('../lib/auth-client.ts', () => ({
  authClient: {
    useSession: () => ({
      data: mocks.userId ? { user: { id: mocks.userId, email: `${mocks.userId}@example.org` } } : null,
      isPending: false,
      error: mocks.sessionError,
      refetch: mocks.refetch,
    }),
    signIn: { email: mocks.signIn },
    signOut: mocks.signOut,
    updateUser: vi.fn(),
  },
}))

vi.mock('../lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../lib/api.ts')>()
  const plans = mocks.plans as Map<string, StoredPlan>
  return {
    ...original,
    planApi: {
      ...original.planApi,
      list: async () => [...plans.values()],
      overview: async () => ({ plans: [...plans.values()], limit: 4 }),
      get: async (id: string) => plans.get(id),
      update: async (id: string, _document: unknown, revision: number) => {
        const current = plans.get(id)
        if (current && current.revision !== revision) return { status: 'conflict', current }
        throw new ApiError(500, 'unknown')
      },
    },
  }
})

const plan = (name = 'Mein Plan') =>
  createPlanFromPreset(examplePreset, {
    id: 'plan-test',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
    name,
  })

const link = (userId: string, syncedUpdatedAt: string) =>
  JSON.stringify({ userId, planId: 'plan-a', revision: 1, syncedUpdatedAt })

function renderApp(path: string, stored?: Plan) {
  const store = createGuestStore(window.localStorage)
  if (stored) store.replacePlan(stored)
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  const app = () => (
    <GuestStoreContext.Provider value={store}>
      <RouterProvider router={router} />
    </GuestStoreContext.Provider>
  )
  render(app())
  return { store, router, user: userEvent.setup() }
}

/** An account plan whose grades only an earlier password opens. */
async function unreadablePlan() {
  const keyring = new GradeKeyring(memoryKeyStore(), { iterations: 1000 })
  await keyring.remember('altes-passwort-123', 'u1')
  const graded = setModuleResult(plan('Kontoplan'), 'INF-101', { kind: 'graded', grade: 1.3 })
  mocks.plans.set('plan-a', {
    id: 'plan-a',
    name: 'Kontoplan',
    revision: 1,
    updatedAt: '2026-09-13T10:00:00.000Z',
    document: await createGradeSealer(keyring).seal('u1', createGuestDocument(graded)),
  })
}

beforeEach(async () => {
  mocks.userId = 'u1'
  mocks.sessionError = null
  mocks.plans.clear()
  vi.clearAllMocks()
  await appGradeKeyring.forgetAll()
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"error":"not_found"}', { status: 404 }))
})

describe('dialogs about the account plan', () => {
  it('names the reason when unlocking fails for another reason than the password', async () => {
    await unreadablePlan()
    const { user } = renderApp('/start')
    const dialog = await screen.findByRole('dialog', { name: 'Noten auf diesem Gerät entsperren' })
    await user.type(within(dialog).getByLabelText('Passwort'), 'irgendein-passwort')

    mocks.signIn.mockResolvedValueOnce({ data: null, error: { status: 429 } })
    await user.click(within(dialog).getByRole('button', { name: 'Entsperren' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Zu viele Versuche')

    mocks.signIn.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await user.click(within(dialog).getByRole('button', { name: 'Entsperren' }))
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('Das hat nicht geklappt'))

    mocks.signIn.mockResolvedValueOnce({ data: null, error: { status: 401 } })
    await user.click(within(dialog).getByRole('button', { name: 'Entsperren' }))
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('Passwort stimmt nicht'))
  })

  it('leaves a way out of unreadable grades: signing out, and the account and legal pages', async () => {
    await unreadablePlan()
    await appGradeKeyring.remember('neues-passwort-456', 'u1')
    const { user, router } = renderApp('/start')
    const name = 'Gespeicherte Noten nicht lesbar'
    const dialog = await screen.findByRole('dialog', { name })

    await user.click(within(dialog).getByRole('link', { name: 'Datenschutz' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(router.state.location.pathname).toBe('/privacy')

    await act(() => router.navigate({ to: '/start' }))
    await user.click(
      within(await screen.findByRole('dialog', { name })).getByRole('button', { name: 'Abmelden' }),
    )
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledTimes(1))
    await waitFor(async () => expect(await appGradeKeyring.keys('u1')).toBeNull())
  })
})

describe('a change on another device', () => {
  const conflict = () => {
    mocks.plans.set('plan-a', {
      id: 'plan-a',
      name: 'Vom Handy',
      revision: 2,
      updatedAt: '2026-09-13T12:00:00.000Z',
      document: createGuestDocument({ ...plan('Vom Handy'), updatedAt: '2026-09-13T12:00:00.000Z' }),
    })
    window.localStorage.setItem(LINK_KEY, link('u1', ''))
  }
  const name = 'Dieser Plan wurde auf einem anderen Gerät geändert'

  it('asks which version to keep and loads the other one', async () => {
    conflict()
    const { user, store } = renderApp('/', plan('Offline bearbeitet'))
    const dialog = await screen.findByRole('dialog', { name })
    expect(store.getState().plan?.name).toBe('Offline bearbeitet')
    await user.click(within(dialog).getByRole('button', { name: 'Version aus dem Konto laden' }))
    await waitFor(() => expect(store.getState().plan?.name).toBe('Vom Handy'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})

describe('what stays in the browser when accounts change', () => {
  it('hides another account’s unsaved plan until it is given up', async () => {
    const foreign = plan('Geheimer Plan')
    window.localStorage.setItem(LINK_KEY, link('u-other', ''))
    const { user, store } = renderApp('/', foreign)
    const dialog = await screen.findByRole('dialog', { name: 'Plan eines anderen Kontos in diesem Browser' })
    expect(dialog).not.toHaveTextContent('Geheimer Plan')
    for (const title of screen.queryAllByText('Geheimer Plan')) expect(title).not.toBeVisible()

    await user.click(within(dialog).getByRole('button', { name: 'Plan entfernen…' }))
    expect(store.getState().plan).not.toBeNull()
    await user.click(await screen.findByRole('button', { name: 'Endgültig entfernen' }))
    await waitFor(() => expect(store.getState().plan).toBeNull())
    expect(window.localStorage.getItem(LINK_KEY)).toBeNull()
  })

  it('keeps unsaved edits after the session ended and asks to sign in again', async () => {
    mocks.userId = null
    window.localStorage.setItem(LINK_KEY, link('u1', ''))
    const { store, user } = renderApp('/', plan())
    expect(await screen.findByText(/Du bist nicht mehr angemeldet/)).toBeInTheDocument()
    expect(store.getState().plan?.name).toBe('Mein Plan')

    await user.click(screen.getByRole('button', { name: 'Aus diesem Browser entfernen…' }))
    await user.click(await screen.findByRole('button', { name: 'Entfernen' }))
    await waitFor(() => expect(store.getState().plan).toBeNull())
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('removes a saved plan and every grade key once nobody is signed in', async () => {
    await appGradeKeyring.remember('ein-passwort-123', 'u-unlinked')
    mocks.userId = null
    const saved = plan()
    window.localStorage.setItem(LINK_KEY, link('u1', saved.updatedAt))
    const { store } = renderApp('/', saved)
    await waitFor(() => expect(store.getState().plan).toBeNull())
    await waitFor(async () => expect(await appGradeKeyring.keys('u-unlinked')).toBeNull())
  })
})

describe('a session that could not be checked', () => {
  beforeEach(() => {
    mocks.userId = null
    mocks.sessionError = { status: 0 }
  })

  it('offers a retry on the account page instead of the sign-in form', async () => {
    const { user, router } = renderApp('/account')
    expect(await screen.findByRole('alert')).toHaveTextContent('nicht erreichbar')
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(mocks.refetch).toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/account')
  })

  it('does not delete only the local copy of an account plan', async () => {
    const saved = plan()
    window.localStorage.setItem(LINK_KEY, link('u1', saved.updatedAt))
    const { user, store } = renderApp('/', saved)
    await user.click(await screen.findByRole('button', { name: 'Weitere Aktionen' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Plan löschen…' }))
    const dialog = await screen.findByRole('alertdialog', { name: '„Mein Plan“ löschen?' })
    await user.click(within(dialog).getByRole('button', { name: 'Plan löschen' }))
    expect(await screen.findByText(/Der Plan ließ sich nicht löschen/)).toBeInTheDocument()
    expect(store.getState().plan?.name).toBe('Mein Plan')
  })
})

describe('header dialogs', () => {
  it.each(['Plan löschen…', 'Auf Standardplan zurücksetzen…', 'Studienbeginn ändern…', 'Noten importieren…'])(
    'closes "%s" when another tab opens a different plan',
    async (action) => {
      mocks.userId = null
      const { user, store } = renderApp('/', plan())
      await user.click(await screen.findByRole('button', { name: 'Weitere Aktionen' }))
      await user.click(await screen.findByRole('menuitem', { name: action }))
      const dialogs = () => [...screen.queryAllByRole('dialog'), ...screen.queryAllByRole('alertdialog')]
      await waitFor(() => expect(dialogs()).toHaveLength(1))
      act(() => store.replacePlan({ ...plan('Aus dem anderen Tab'), id: 'plan-other' }))
      await waitFor(() => expect(dialogs()).toHaveLength(0))
      expect(store.getState().plan?.name).toBe('Aus dem anderen Tab')
    },
  )
})
