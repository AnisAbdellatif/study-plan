import { createPlanFromPreset } from '@study-plan/shared'
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n/index.ts'
import { createGuestStore, GuestStoreContext, STORAGE_KEY } from '../store/guest-store.ts'
import { examplePreset } from '../test/fixtures.ts'
import { AccountButton } from './account-button.tsx'
import { ASSISTANT_CONSENT_KEY } from './study-assistant.tsx'
import { setDraft, useConversation } from './study-assistant-store.ts'

const mocks = vi.hoisted(() => ({
  signedIn: true,
  sessionFailed: false,
  signOut: vi.fn(async (): Promise<unknown> => ({ data: { success: true }, error: null })),
  stop: vi.fn(),
  flush: vi.fn(async () => true),
  retrySession: vi.fn(),
}))

vi.mock('../lib/auth-client.ts', () => ({ authClient: { signOut: mocks.signOut } }))

vi.mock('./account-sync.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./account-sync.tsx')>()),
  useAccountSync: () => ({
    user: mocks.signedIn ? { id: 'u1', email: 'studi@example.org', role: 'user' } : null,
    state: { kind: 'synced', savedAt: '2026-09-13T10:00:00Z' },
    sessionPending: false,
    sessionFailed: mocks.sessionFailed,
    retrySession: mocks.retrySession,
    sync: { stop: mocks.stop, flush: mocks.flush, getState: () => ({ kind: 'synced' }) },
  }),
}))

function renderAt(path: string) {
  const rootRoute = createRootRoute({ component: () => <AccountButton /> })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const store = createGuestStore(window.localStorage)
  store.replacePlan(
    createPlanFromPreset(examplePreset, {
      id: 'plan-test',
      startTerm: { season: 'winter', year: 2026 },
      now: new Date('2026-09-13T10:00:00Z'),
    }),
  )
  render(
    <GuestStoreContext.Provider value={store}>
      <RouterProvider router={router} />
    </GuestStoreContext.Provider>,
  )
  return router
}

async function chooseSignOut() {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: /Konto/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'Abmelden' }))
  return user
}

beforeEach(async () => {
  await i18n.changeLanguage('de')
  mocks.sessionFailed = false
  mocks.signOut.mockClear()
  mocks.stop.mockClear()
  mocks.retrySession.mockClear()
})

describe('account button', () => {
  it('signs out from the account menu and stops syncing', async () => {
    mocks.signedIn = true
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, '1')
    setDraft('u1', 'plan-a', 'Meine Frage')
    const router = renderAt('/plan/update')
    const user = userEvent.setup()
    expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull()

    await user.click(await screen.findByRole('button', { name: /Konto/ }))
    expect(await screen.findByText('studi@example.org')).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Konto verwalten' })).toBeInTheDocument()

    await user.click(screen.getByRole('menuitem', { name: 'Abmelden' }))
    await vi.waitFor(() => expect(mocks.stop).toHaveBeenCalled())
    expect(mocks.signOut).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/start'))
    // Signing out also removes the plan from this browser.
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(window.localStorage.getItem(ASSISTANT_CONSENT_KEY)).toBeNull()
    expect(renderHook(() => useConversation('u1', 'plan-a')).result.current.draft).toBe('')
  })

  it.each([
    ['the server refuses', async () => ({ data: null, error: { status: 500 } })],
    [
      'there is no connection',
      async () => {
        throw new TypeError('Failed to fetch')
      },
    ],
  ])('keeps everything and says so when signing out fails because %s', async (_reason, answer) => {
    mocks.signedIn = true
    mocks.signOut.mockImplementationOnce(answer)
    const router = renderAt('/plan/update')
    await chooseSignOut()

    expect(await screen.findByRole('alert')).toHaveTextContent('Du bist noch angemeldet')
    expect(mocks.stop).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull()
    expect(router.state.location.pathname).toBe('/plan/update')
  })

  it('asks before signing out when edits are not saved, and offers the export', async () => {
    mocks.signedIn = true
    mocks.flush.mockResolvedValueOnce(false)
    renderAt('/plan/update')
    const user = await chooseSignOut()

    const dialog = await screen.findByRole('alertdialog', { name: /nicht gesicherte Daten/ })
    expect(mocks.signOut).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('button', { name: 'Exportieren' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Trotzdem abmelden' }))
    await vi.waitFor(() => expect(mocks.stop).toHaveBeenCalled())
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('offers a retry instead of signing in when the session could not be checked', async () => {
    mocks.signedIn = false
    mocks.sessionFailed = true
    renderAt('/plan/update')
    await userEvent.setup().click(await screen.findByRole('button', { name: /Konto nicht erreichbar/ }))
    expect(mocks.retrySession).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('link', { name: 'Anmelden' })).not.toBeInTheDocument()
  })

  it('offers to sign in when signed out, except on the sign-in page itself', async () => {
    mocks.signedIn = false
    renderAt('/plan/update')
    expect(await screen.findByRole('link', { name: 'Anmelden' })).toBeInTheDocument()
  })

  it('stays out of the way on the sign-in page', async () => {
    mocks.signedIn = false
    renderAt('/sign-in')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByRole('link', { name: 'Anmelden' })).not.toBeInTheDocument()
  })
})
