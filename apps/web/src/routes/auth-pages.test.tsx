import { createGuestDocument, createPlanFromPreset, setModuleResult } from '@study-plan/shared'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appGradeKeyring } from '../lib/app-grade-keyring.ts'
import { authClient } from '../lib/auth-client.ts'
import { downloadFile } from '../lib/files.ts'
import { createGradeSealer } from '../lib/grade-sealer.ts'
import { createAppRouter } from '../router.tsx'
import { createGuestStore, GuestStoreContext } from '../store/guest-store.ts'
import { examplePreset } from '../test/fixtures.ts'

const mocks = vi.hoisted(() => ({
  signedIn: false,
  syncKind: 'synced',
  stop: vi.fn(),
  endSession: vi.fn(),
  switchTo: vi.fn(async () => true),
  otherPlanDeleted: vi.fn(),
}))

vi.mock('../components/account-sync.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../components/account-sync.tsx')>()),
  useAccountSync: () => ({
    user: mocks.signedIn ? { id: 'u1', email: 'studi@example.org', role: 'user' } : null,
    state: { kind: 'synced', savedAt: '2026-09-13T10:00:00.000Z' },
    sessionPending: false,
    sync: {
      stop: mocks.stop,
      endSession: mocks.endSession,
      switchTo: mocks.switchTo,
      otherPlanDeleted: mocks.otherPlanDeleted,
      linkedPlanId: () => 'plan-a',
      getState: () => ({ kind: mocks.syncKind }),
    },
  }),
}))

vi.mock('../lib/files.ts', async (importOriginal) => {
  const downloadFile = vi.fn()
  return {
    ...(await importOriginal<typeof import('../lib/files.ts')>()),
    downloadFile,
    downloadJson: (name: string, data: unknown) =>
      downloadFile(name, JSON.stringify(data), 'application/json'),
  }
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Answers by "METHOD path"; anything else is a 404. */
let answers: Record<string, () => Response>

const plan = createPlanFromPreset(examplePreset, {
  id: 'plan-test',
  startTerm: { season: 'winter', year: 2026 },
  now: new Date('2026-09-13T10:00:00Z'),
  name: 'Mein Plan',
})

function renderAt(path: string) {
  const store = createGuestStore(window.localStorage)
  store.replacePlan(plan)
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  render(
    <GuestStoreContext.Provider value={store}>
      <RouterProvider router={router} />
    </GuestStoreContext.Provider>,
  )
  return { store, router, user: userEvent.setup() }
}

beforeEach(() => {
  mocks.signedIn = false
  mocks.syncKind = 'synced'
  vi.clearAllMocks()
  answers = {
    'GET /api/plans': () =>
      json({
        plans: [
          { id: 'plan-a', name: 'Informatik', revision: 1, updatedAt: '2026-09-13T10:00:00.000Z' },
          { id: 'plan-b', name: 'Zweitstudium', revision: 1, updatedAt: '2026-09-12T10:00:00.000Z' },
        ],
        limit: 4,
      }),
  }
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname
    return answers[`${init?.method ?? 'GET'} ${path}`]?.() ?? json({ error: 'not_found' }, 404)
  })
})

describe('sign-in page', () => {
  it('reports an expired verification link instead of a confirmed address', async () => {
    renderAt('/sign-in?verified=1&error=TOKEN_EXPIRED')
    expect(await screen.findByRole('alert')).toHaveTextContent('ungültig oder abgelaufen')
    expect(screen.queryByText(/ist bestätigt/)).not.toBeInTheDocument()
  })

  it('ends the loading state with a message when the network fails', async () => {
    vi.mocked(authClient.signIn.email).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { user } = renderAt('/sign-in')
    await user.type(await screen.findByLabelText('E-Mail-Adresse'), 'studi@example.org')
    await user.type(screen.getByLabelText('Passwort'), 'irgendein-passwort')
    await user.click(screen.getByRole('button', { name: 'Anmelden' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Das hat nicht geklappt')
    expect(screen.getByRole('button', { name: 'Anmelden' })).toBeEnabled()
  })

  it('does not claim that a confirmation email was sent when the request failed', async () => {
    vi.mocked(authClient.signIn.email).mockResolvedValueOnce({ data: null, error: { status: 403 } } as never)
    vi.mocked(authClient.sendVerificationEmail)
      .mockResolvedValueOnce({ data: null, error: { status: 429 } } as never)
      .mockResolvedValueOnce({ data: { status: true }, error: null } as never)
    const { user } = renderAt('/sign-in')
    await user.type(await screen.findByLabelText('E-Mail-Adresse'), 'studi@example.org')
    await user.type(screen.getByLabelText('Passwort'), 'irgendein-passwort')
    await user.click(screen.getByRole('button', { name: 'Anmelden' }))
    const resend = await screen.findByRole('button', { name: 'Bestätigungs-E-Mail erneut senden' })
    await user.click(resend)
    expect(await screen.findByText(/Zu viele Versuche/)).toBeInTheDocument()
    expect(screen.queryByText(/neue Bestätigungs-E-Mail geschickt/)).not.toBeInTheDocument()
    await user.click(resend)
    expect(await screen.findByText(/neue Bestätigungs-E-Mail geschickt/)).toBeInTheDocument()
  })
})

describe('forgot password page', () => {
  it.each([
    ['a request that never arrived', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a server error', () => Promise.resolve({ data: null, error: { status: 500 } })],
  ])('reports %s', async (_case, answer) => {
    vi.mocked(authClient.requestPasswordReset)
      .mockImplementationOnce(answer as never)
      .mockResolvedValueOnce({ data: { status: true }, error: null } as never)
    const { user } = renderAt('/forgot-password')
    await user.type(await screen.findByLabelText('E-Mail-Adresse'), 'studi@example.org')
    const submit = screen.getByRole('button', { name: 'Link anfordern' })
    await user.click(submit)
    expect(await screen.findByRole('alert')).toHaveTextContent('Das hat nicht geklappt')
    await user.click(submit)
    expect(await screen.findByText(/Falls es ein Konto mit dieser Adresse gibt/)).toBeInTheDocument()
  })
})

describe('unsubscribe page', () => {
  it.each([
    [400, 'Der Link ist ungültig'],
    [500, 'Das hat nicht geklappt'],
  ])('tells a bad link from a server error (%s)', async (status, text) => {
    vi.mocked(globalThis.fetch).mockImplementation(async () => json({ error: 'invalid_token' }, status))
    const { user } = renderAt('/unsubscribe?token=abc')
    await user.click(await screen.findByRole('button', { name: 'Erinnerungen ausschalten' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
  })
})

describe('account page', () => {
  beforeEach(() => {
    mocks.signedIn = true
  })

  it('keeps the plan in this browser when the account is deleted', async () => {
    vi.mocked(authClient.deleteUser).mockResolvedValueOnce({ data: {}, error: null } as never)
    const { user, store, router } = renderAt('/account')
    await user.type(await screen.findByLabelText('Passwort zur Bestätigung'), 'richtig-langes-passwort')
    await appGradeKeyring.remember('richtig-langes-passwort', 'u1')
    await user.click(screen.getByRole('button', { name: 'Konto löschen…' }))
    await user.click(await screen.findByRole('button', { name: 'Endgültig löschen' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(mocks.stop).toHaveBeenCalled()
    expect(store.getState().plan?.name).toBe('Mein Plan')
    await waitFor(async () => expect(await appGradeKeyring.keys('u1')).toBeNull())
  })

  it('leaves another account’s hidden plan with its owner when the account is deleted', async () => {
    mocks.syncKind = 'foreign_plan'
    vi.mocked(authClient.deleteUser).mockResolvedValueOnce({ data: {}, error: null } as never)
    const { user, router } = renderAt('/account')
    await user.type(await screen.findByLabelText('Passwort zur Bestätigung'), 'richtig-langes-passwort')
    await user.click(screen.getByRole('button', { name: 'Konto löschen…' }))
    await user.click(await screen.findByRole('button', { name: 'Endgültig löschen' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(mocks.endSession).toHaveBeenCalled()
    expect(mocks.stop).not.toHaveBeenCalled()
  })

  it('keeps the reminder checkbox when saving it fails, and loads it again after an error', async () => {
    let settings = () => json({ error: 'unknown' }, 500)
    answers['GET /api/account/notifications'] = () => settings()
    const { user } = renderAt('/account')
    const section = within(await screen.findByRole('region', { name: 'E-Mail-Erinnerungen' }))
    const retry = await section.findByRole('button', { name: 'Erneut versuchen' })
    settings = () => json({ examReminders: false })
    await user.click(retry)
    const checkbox = await section.findByRole('checkbox')
    await user.click(checkbox)
    expect(await section.findByRole('alert')).toBeInTheDocument()
    expect(section.getByRole('checkbox')).not.toBeChecked()
  })

  it('loads the plans again after an error and opens a saved one', async () => {
    const overview = answers['GET /api/plans'] as () => Response
    answers['GET /api/plans'] = () => json({ error: 'unknown' }, 500)
    const { user, router } = renderAt('/account')
    const section = within(await screen.findByRole('region', { name: 'Deine Pläne' }))
    const retry = await section.findByRole('button', { name: 'Erneut versuchen' })
    answers['GET /api/plans'] = overview
    await user.click(retry)

    mocks.switchTo.mockResolvedValueOnce(false)
    await user.click(await section.findByRole('button', { name: 'Zweitstudium öffnen' }))
    expect(await section.findByRole('alert')).toHaveTextContent('ließ sich nicht öffnen')
    expect(router.state.location.pathname).toBe('/account')
    await user.click(section.getByRole('button', { name: 'Zweitstudium öffnen' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(mocks.switchTo).toHaveBeenCalledWith('plan-b')
  })

  it('tells the sync when a plan was deleted, so a plan that did not fit can be uploaded', async () => {
    answers['DELETE /api/plans/plan-b'] = () => new Response(null, { status: 204 })
    const { user } = renderAt('/account')
    await user.click(await screen.findByRole('button', { name: 'Zweitstudium löschen' }))
    expect(mocks.otherPlanDeleted).not.toHaveBeenCalled()
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /löschen/ }))
    await waitFor(() => expect(mocks.otherPlanDeleted).toHaveBeenCalledOnce())
  })

  it('opens one plan at a time, and shows a conflict that came up while saving the open one', async () => {
    const overview = answers['GET /api/plans'] as () => Response
    const { plans } = (await overview().json()) as { plans: object[] }
    answers['GET /api/plans'] = () =>
      json({ plans: [...plans, { ...plans[1], id: 'plan-c', name: 'Dritter Plan' }], limit: 4 })
    let answer = (_opened: boolean) => {}
    mocks.switchTo.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const { user, router } = renderAt('/account')
    await user.click(await screen.findByRole('button', { name: 'Zweitstudium öffnen' }))
    expect(screen.getByRole('button', { name: 'Dritter Plan öffnen' })).toBeDisabled()
    mocks.syncKind = 'choose'
    answer(false)
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('downloads readable grades where this device can decrypt them', async () => {
    const { user } = renderAt('/account')
    const download = await screen.findByRole('button', { name: 'Daten herunterladen (JSON)' })
    // Stored after mounting: the provider around the mocked hook sees no session and removes every key.
    await appGradeKeyring.remember('richtig-langes-passwort', 'u1')
    const graded = setModuleResult(plan, 'INF-101', { kind: 'graded', grade: 1.3 })
    const document = await createGradeSealer(appGradeKeyring).seal('u1', createGuestDocument(graded))
    expect(JSON.stringify(document)).not.toContain('"grade":1.3')
    answers['GET /api/account/export'] = () =>
      json({ profile: { email: 'studi@example.org' }, plans: [{ id: 'plan-a', document }] })
    await user.click(download)
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1))
    const content = vi.mocked(downloadFile).mock.calls[0]?.[1]
    expect(content).toContain('"grade":1.3')
    expect(content).not.toContain('encryptedGrades')
    expect(content).toContain('studi@example.org')
  })
})
