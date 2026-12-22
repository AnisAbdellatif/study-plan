import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createExamplePlan } from '../demo.ts'
import i18n from '../i18n/index.ts'
import { createAppRouter } from '../router.tsx'
import { createGuestStore, GuestStoreContext } from '../store/guest-store.ts'

const session = vi.hoisted(() => ({ signedIn: false, pending: false, role: 'user' }))
const sync = vi.hoisted(() => ({
  mustSaveFirst: (): boolean => false,
  linkedPlanId: (): string | null => null,
  startNewPlan: async () => true,
}))

vi.mock('../components/account-sync.tsx', async (importOriginal) => {
  const original = await importOriginal<typeof import('../components/account-sync.tsx')>()
  return {
    ...original,
    useAccountSync: () => ({
      user: session.signedIn ? { id: 'u1', email: 'studi@example.org', role: session.role } : null,
      sessionPending: session.pending,
      state: { kind: 'signed_out' },
      sync,
    }),
  }
})

function renderStart(path = '/start') {
  const store = createGuestStore(window.localStorage)
  render(
    <GuestStoreContext.Provider value={store}>
      <RouterProvider router={createAppRouter(createMemoryHistory({ initialEntries: [path] }))} />
    </GuestStoreContext.Provider>,
  )
  return store
}

beforeEach(async () => {
  await i18n.changeLanguage('de')
  window.localStorage.clear()
  session.role = 'user'
  sync.mustSaveFirst = () => false
})

describe('sign-in link on the start page', () => {
  it('is shown to visitors who are not signed in', async () => {
    session.signedIn = false
    session.pending = false
    renderStart()
    expect(await screen.findByRole('link', { name: 'Anmelden' })).toBeInTheDocument()
  })

  it('is hidden once signed in', async () => {
    session.signedIn = true
    session.pending = false
    renderStart()
    expect(await screen.findByRole('heading', { level: 1, name: 'Studienplan anlegen' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Anmelden' })).not.toBeInTheDocument()
  })

  it('does not flash while the session is loading', async () => {
    session.signedIn = false
    session.pending = true
    renderStart()
    expect(await screen.findByRole('heading', { level: 1, name: 'Studienplan anlegen' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Anmelden' })).not.toBeInTheDocument()
  })
})

describe('a plan that is saved in the account', () => {
  const createExample = async (whileAsking = () => {}) => {
    session.signedIn = true
    session.pending = false
    sync.mustSaveFirst = () => true
    createGuestStore(window.localStorage).replacePlan(createExamplePlan('linked'))
    const store = renderStart()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Mit Beispiel ausprobieren' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Neuen Plan öffnen?' })
    expect(dialog).toHaveTextContent('Dein bisheriger Plan bleibt samt Noten in deinem Konto gespeichert.')
    whileAsking()
    await user.click(within(dialog).getByRole('button', { name: 'Neuen Plan öffnen' }))
    return store
  }

  it('is saved and unlinked before the new plan opens', async () => {
    let openPlanId: string | undefined
    sync.startNewPlan = async () => {
      openPlanId = createGuestStore(window.localStorage).getState().plan?.id
      return true
    }
    const store = await createExample()
    await waitFor(() => expect(store.getState().plan?.id).not.toBe('linked'))
    expect(openPlanId).toBe('linked')
  })

  it('stays open when the account cannot be reached', async () => {
    sync.startNewPlan = async () => false
    const store = await createExample()
    // The programme list can't load in this test and has its own alert.
    expect(await screen.findByText(/Dein bisheriger Plan ist unverändert\./)).toHaveAttribute('role', 'alert')
    expect(store.getState().plan?.id).toBe('linked')
  })

  it('stays open when the account refused it after the dialog said it stays there', async () => {
    sync.startNewPlan = async () => false
    const store = await createExample(() => {
      sync.mustSaveFirst = () => false
    })
    expect(await screen.findByText(/Dein bisheriger Plan ist unverändert\./)).toHaveAttribute('role', 'alert')
    expect(store.getState().plan?.id).toBe('linked')
  })
})

describe('admin link on the landing page', () => {
  it('is shown to admins only', async () => {
    session.signedIn = true
    session.pending = false
    session.role = 'admin'
    renderStart('/about')
    expect(await screen.findByRole('button', { name: i18n.t('auth:account.adminLink') })).toBeInTheDocument()
  })

  it('is hidden from students', async () => {
    session.signedIn = true
    session.pending = false
    renderStart('/about')
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('button', { name: i18n.t('auth:account.adminLink') })).not.toBeInTheDocument()
  })
})
