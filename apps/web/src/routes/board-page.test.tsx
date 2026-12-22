import { createPlanFromPreset, moveModule, type Plan, PlanError } from '@study-plan/shared'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../lib/api.ts'
import { NEW_PLAN_KEY } from '../lib/plan-sync.ts'
import { createAppRouter } from '../router.tsx'
import { createGuestStore, GuestStoreContext } from '../store/guest-store.ts'
import { examplePreset, luhPreset } from '../test/fixtures.ts'

const mocks = vi.hoisted(() => ({ userId: null as string | null, list: vi.fn(), create: vi.fn() }))

vi.mock('../lib/auth-client.ts', () => ({
  authClient: {
    useSession: () => ({
      data: mocks.userId ? { user: { id: mocks.userId, email: 'kim@example.org' } } : null,
      isPending: false,
      error: null,
      refetch: async () => {},
    }),
    updateUser: vi.fn(),
  },
}))

vi.mock('../lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../lib/api.ts')>()
  return { ...original, planApi: { ...original.planApi, list: mocks.list, create: mocks.create } }
})

const makePlan = (preset = examplePreset, year = 2026): Plan =>
  createPlanFromPreset(preset, {
    id: 'plan-test',
    startTerm: { season: 'winter', year },
    now: new Date('2026-09-13T10:00:00Z'),
  })

function renderAt(path: string, plan?: Plan) {
  const store = createGuestStore(window.localStorage)
  if (plan) store.replacePlan(plan)
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  render(
    <GuestStoreContext.Provider value={store}>
      <RouterProvider router={router} />
    </GuestStoreContext.Provider>,
  )
  return { store, router, user: userEvent.setup() }
}

async function openCardMenu(user: UserEvent, name: string, item: string) {
  await user.click(await screen.findByRole('button', { name: `Aktionen für ${name}` }))
  await user.click(await screen.findByRole('menuitem', { name: item }))
}

const LANDING = 'Dein Studium, klar geplant.'

beforeEach(() => {
  mocks.userId = null
  mocks.list.mockReset()
  mocks.create.mockReset()
})

describe('without a plan in this browser', () => {
  it('shows guests the introduction', async () => {
    renderAt('/')
    expect(await screen.findByRole('heading', { level: 1, name: LANDING })).toBeInTheDocument()
  })

  it('shows that the account plan is loading, then the introduction for an account without plans', async () => {
    mocks.userId = 'u1'
    let answer = (_plans: unknown[]) => {}
    mocks.list.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    renderAt('/')
    expect(await screen.findByText('Wird geladen…')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: LANDING })).not.toBeInTheDocument()
    answer([])
    expect(await screen.findByRole('heading', { level: 1, name: LANDING })).toBeInTheDocument()
  })

  it('offers another try when the account plan could not be loaded', async () => {
    mocks.userId = 'u1'
    mocks.list.mockRejectedValueOnce(new ApiError(500, 'unknown')).mockResolvedValue([])
    const { user } = renderAt('/')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('konnte gerade nicht aus dem Konto geladen werden')
    expect(screen.queryByRole('heading', { name: LANDING })).not.toBeInTheDocument()
    await user.click(within(alert).getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByRole('heading', { level: 1, name: LANDING })).toBeInTheDocument()
    expect(mocks.list).toHaveBeenCalledTimes(2)
  })

  it('keeps the header and the focus while the account plan does not load', async () => {
    mocks.userId = 'u1'
    mocks.list.mockRejectedValue(new ApiError(500, 'unknown'))
    const { user } = renderAt('/')
    await user.click(await screen.findByRole('button', { name: 'Erneut versuchen' }))
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
    expect(screen.getByRole('button', { name: /Konto/ })).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('link')).toHaveAttribute('href', '/start')
  })

  it('loads again after a plan that was never saved is gone', async () => {
    mocks.userId = 'u1'
    mocks.create.mockRejectedValue(new ApiError(500, 'unknown'))
    mocks.list.mockResolvedValue([])
    window.localStorage.setItem(NEW_PLAN_KEY, 'u1')
    const { store, user } = renderAt('/', makePlan())
    await waitFor(() => expect(mocks.create).toHaveBeenCalled())
    await screen.findByText(/nicht im Konto gespeichert werden/)
    act(() => store.replacePlan(null))
    const calls = mocks.list.mock.calls.length
    await user.click(await screen.findByRole('button', { name: 'Erneut versuchen' }))
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(calls + 1))
    expect(await screen.findByRole('heading', { level: 1, name: LANDING })).toBeInTheDocument()
  })
})

describe('phone tabs', () => {
  const nav = () => within(screen.getByRole('navigation', { name: 'Planansicht' }))

  it('keeps the tab in the address without adding history entries', async () => {
    const { router, user } = renderAt('/?tab=hints', makePlan())
    await screen.findByRole('navigation', { name: 'Planansicht' })
    expect(nav().getByRole('button', { name: /^Hinweise/ })).toHaveAttribute('aria-current', 'page')
    const entries = router.history.length

    await user.click(nav().getByRole('button', { name: 'Stand' }))
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: 'status' }))
    expect(nav().getByRole('button', { name: 'Stand' })).toHaveAttribute('aria-current', 'page')

    await user.click(nav().getByRole('button', { name: 'Plan' }))
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(router.history.length).toBe(entries)
  })

  it('falls back to the plan for an unknown tab', async () => {
    renderAt('/?tab=nope', makePlan())
    await screen.findByRole('navigation', { name: 'Planansicht' })
    expect(nav().getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('announcing what the result dialog changed', () => {
  const NAME = 'Grundlagen der Programmierung'
  const RECOGNITION = /anderswo|angerechnet|anerkennen/i

  async function save(user: UserEvent, fill: (dialog: HTMLElement) => Promise<unknown> | unknown) {
    await openCardMenu(user, NAME, 'Note eintragen…')
    const dialog = await screen.findByRole('dialog', { name: NAME })
    await fill(dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
  }

  it('names the exam date instead of a removed result', async () => {
    const { user } = renderAt('/', makePlan())
    await save(user, (dialog) =>
      fireEvent.change(within(dialog).getByLabelText(/Prüfungstermin/), { target: { value: '2027-02-15' } }),
    )
    expect(await screen.findByText(`${NAME}: Prüfungstermin Mo., 15.02.2027 eingetragen`)).toBeInTheDocument()

    await save(user, (dialog) =>
      fireEvent.change(within(dialog).getByLabelText(/Prüfungstermin/), { target: { value: '' } }),
    )
    expect(await screen.findByText(`${NAME}: Prüfungstermin entfernt`)).toBeInTheDocument()
  })

  it('names every change, and a result only when it changed', async () => {
    const { user } = renderAt('/', makePlan())
    await save(user, async (dialog) => {
      await user.selectOptions(within(dialog).getByLabelText('Note'), '1,3')
      await user.click(within(dialog).getByRole('checkbox', { name: RECOGNITION }))
    })
    expect(
      await screen.findByText(`${NAME}: Note 1,3 eingetragen, Anerkennung gespeichert`),
    ).toBeInTheDocument()

    await save(user, () => {})
    expect(await screen.findByText(`${NAME} gespeichert`)).toBeInTheDocument()

    await save(user, async (dialog) => {
      await user.selectOptions(within(dialog).getByLabelText('Note'), 'open')
      await user.click(within(dialog).getByRole('checkbox', { name: RECOGNITION }))
    })
    expect(await screen.findByText(`${NAME}: Ergebnis entfernt, Anerkennung entfernt`)).toBeInTheDocument()
  })
})

describe('a board action that fails', () => {
  it('says so visibly until the next change', async () => {
    const { store, user } = renderAt('/', makePlan())
    vi.spyOn(store, 'updatePlan').mockImplementationOnce(() => {
      throw new PlanError('Unknown module')
    })
    const selfStudy = 'Nur zum Lernen (zählt nicht mit)'
    await openCardMenu(user, 'Lineare Algebra I', selfStudy)
    expect(await screen.findByRole('alert')).toHaveTextContent('Das hat nicht geklappt.')

    await openCardMenu(user, 'Lineare Algebra I', selfStudy)
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })
})

describe('picking modules for a group', () => {
  const plan = () => {
    let next = makePlan(luhPreset)
    next = moveModule(moveModule(next, 'VI-AI1', 's5'), 'VI-BSB', 's5')
    return moveModule(next, 'GI-RN', null)
  }
  const nameOf = (code: string) => plan().modules.find((module) => module.code === code)?.name ?? code
  const selection = () => screen.queryByRole('region', { name: 'Auswahl zum Gruppieren' })

  it('keeps the selection when Escape only clears the search', async () => {
    const { user } = renderAt('/', plan())
    await openCardMenu(user, nameOf('VI-AI1'), 'Zum Gruppieren auswählen')
    expect(selection()).toBeInTheDocument()

    const search = screen.getByRole('searchbox', { name: 'Nicht eingeplante Module durchsuchen' })
    await user.type(search, 'netz{Escape}')
    expect(search).toHaveValue('')
    expect(selection()).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(selection()).not.toBeInTheDocument()
  })

  it('stacks undo and the selection, and hides both over the assistant on phones', async () => {
    const { user } = renderAt('/', plan())
    await openCardMenu(user, nameOf('GI-GDS'), 'Nur zum Lernen (zählt nicht mit)')
    await openCardMenu(user, nameOf('VI-AI1'), 'Zum Gruppieren auswählen')
    const stack = screen.getByRole('button', { name: 'Rückgängig' }).parentElement
    expect(selection()?.parentElement).toBe(stack)
    expect(stack).toHaveClass('flex-col')
    expect(stack).not.toHaveClass('max-sm:hidden')

    await user.click(screen.getByRole('button', { name: 'Assistent' }))
    await waitFor(() => expect(stack).toHaveClass('max-sm:hidden'))
  })
})

describe('admission to the thesis', () => {
  it('does not count modules left open in semesters that are over', async () => {
    renderAt('/', makePlan(luhPreset, 2020))
    expect(await screen.findByTestId('requirement-forecast')).toHaveTextContent(
      'Mit den eingeplanten Modulen kommst du nicht auf 120 LP.',
    )
  })
})
