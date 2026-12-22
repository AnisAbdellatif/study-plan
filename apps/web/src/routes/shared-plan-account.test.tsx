import {
  addCustomModule,
  createPlanFromPreset,
  groupModuleCodes,
  moveModule,
  setSelfStudy,
  toSharedPlan,
} from '@study-plan/shared'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../lib/api.ts'
import { LINK_KEY } from '../lib/plan-sync.ts'
import { createAppRouter } from '../router.tsx'
import { createGuestStore, GuestStoreContext } from '../store/guest-store.ts'
import { luhPreset } from '../test/fixtures.ts'

const mocks = vi.hoisted(() => ({ userId: null as string | null, list: vi.fn(), share: vi.fn() }))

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
  return {
    ...original,
    planApi: { ...original.planApi, list: mocks.list },
    shareApi: { ...original.shareApi, get: mocks.share },
  }
})

const basePlan = () =>
  createPlanFromPreset(luhPreset, {
    id: 'plan-test',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })

const response = (plan = basePlan()) => ({
  name: 'Plan von Kim',
  updatedAt: '2026-09-12T10:00:00.000Z',
  sharedAt: '2026-09-12T10:00:00.000Z',
  includeGrades: false,
  plan: toSharedPlan(plan),
})

function renderShared() {
  const store = createGuestStore(window.localStorage)
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: ['/shared/AAAAAAAAAAAAAAAAAAAAAAAA'] }),
  )
  render(
    <GuestStoreContext.Provider value={store}>
      <RouterProvider router={router} />
    </GuestStoreContext.Provider>,
  )
  return { store, router, user: userEvent.setup() }
}

const adopt = () => screen.findByRole('button', { name: 'Als eigenen Plan übernehmen' })

beforeEach(() => {
  mocks.userId = null
  mocks.list.mockReset()
  mocks.share.mockReset().mockResolvedValue(response())
})

describe('adopting a shared plan while signed in', () => {
  it('waits until the account is connected', async () => {
    mocks.userId = 'u1'
    let answer = (_plans: unknown[]) => {}
    mocks.list.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const { store, user } = renderShared()
    expect(await adopt()).toBeDisabled()
    answer([])
    await waitFor(async () => expect(await adopt()).toBeEnabled())
    await user.click(await adopt())
    await waitFor(() => expect(store.getState().plan?.preset.id).toBe(luhPreset.id))
  })

  it('asks before replacing an account plan that did not load', async () => {
    mocks.userId = 'u1'
    mocks.list.mockRejectedValue(new ApiError(500, 'unknown'))
    window.localStorage.setItem(
      LINK_KEY,
      JSON.stringify({ userId: 'u1', planId: 'plan-a', revision: 1, syncedUpdatedAt: '2026-09-01' }),
    )
    const { store, user } = renderShared()
    await waitFor(async () => expect(await adopt()).toBeEnabled())
    await user.click(await adopt())
    expect(await screen.findByRole('alertdialog', { name: 'Deinen Plan ersetzen?' })).toHaveTextContent(
      'in deinem Konto',
    )
    expect(store.getState().plan).toBeNull()
  })
})

describe('a shared plan that did not load', () => {
  it('can be loaded again', async () => {
    mocks.share.mockReset().mockRejectedValueOnce(new ApiError(500, 'unknown')).mockResolvedValue(response())
    const { user } = renderShared()
    expect(await screen.findByRole('alert')).toHaveTextContent('konnte gerade nicht geladen werden')
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByRole('heading', { name: 'Plan von Kim' })).toBeInTheDocument()
  })

  it('keeps the focus on the heading when another try fails as well', async () => {
    mocks.share.mockReset().mockRejectedValue(new ApiError(500, 'unknown'))
    const { user } = renderShared()
    await user.click(await screen.findByRole('button', { name: 'Erneut versuchen' }))
    await waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  })

  it('offers no other try for a link that does not exist', async () => {
    mocks.share.mockReset().mockRejectedValue(new ApiError(404, 'not_found'))
    renderShared()
    expect(await screen.findByRole('alert')).toHaveTextContent('Dieser Link wurde deaktiviert')
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument()
  })
})

describe('cards of a shared plan', () => {
  it('name the area, self-study and undecided groups in text', async () => {
    const custom = addCustomModule(basePlan(), {
      name: 'Quanteninformatik',
      credits: 5,
      grading: 'graded',
      countsTowardAverage: true,
      offering: 'both',
      areaId: 'vertiefung-informatik',
    })
    let plan = moveModule(custom.plan, custom.code, 's5')
    plan = groupModuleCodes(moveModule(moveModule(plan, 'VI-AI1', 's5'), 'VI-BSB', 's5'), [
      'VI-AI1',
      'VI-BSB',
    ])
    mocks.share.mockResolvedValue(response(setSelfStudy(plan, 'GI-GDS', true)))
    renderShared()
    await screen.findByRole('heading', { name: 'Plan von Kim' })
    const card = (code: string) => {
      const name = plan.modules.find((module) => module.code === code)?.name ?? code
      return screen.getByText(name).closest('li')
    }
    expect(card(custom.code)).toHaveTextContent('Vertiefung der Informatik')
    expect(card(custom.code)).toHaveTextContent('Eigenes Modul')
    expect(card('GI-GDS')).toHaveTextContent('zählt nicht')
    expect(card('VI-AI1')).toHaveTextContent('Einer von 2 · zählt als 5 LP')
    expect(card('GI-RN')).not.toHaveTextContent('zählt')
    // Sighted readers match the letter with the legend.
    const legend = screen.getByRole('list', { name: 'Bereiche' })
    expect(within(legend).getByText('Vertiefung der Informatik')).toHaveTextContent(/^F/)
    expect(within(card(custom.code) as HTMLElement).getByText('F')).toBeInTheDocument()
  })
})
