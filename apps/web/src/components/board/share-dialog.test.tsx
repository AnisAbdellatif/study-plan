import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreatedShare, ShareStatus } from '../../lib/api.ts'
import type { SyncState } from '../../lib/plan-sync.ts'
import { ShareDialog } from './share-dialog.tsx'

const mocks = vi.hoisted(() => ({
  state: { kind: 'synced', savedAt: '2026-09-13T10:00:00.000Z' } as unknown,
  linked: 'plan-a' as string | null,
  uploadLocal: vi.fn(async () => {}),
  retry: vi.fn(async () => {}),
  status: vi.fn(),
  create: vi.fn(),
  revoke: vi.fn(),
}))

vi.mock('../account-sync.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../account-sync.tsx')>()),
  useAccountSync: () => ({
    user: { id: 'u1', email: 'u1@example.org' },
    state: mocks.state,
    sync: { linkedPlanId: () => mocks.linked, uploadLocal: mocks.uploadLocal, retry: mocks.retry },
  }),
}))

vi.mock('../../lib/api.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api.ts')>()),
  shareApi: { status: mocks.status, create: mocks.create, revoke: mocks.revoke },
}))

const noLink: ShareStatus = { active: false, createdAt: null, includeGrades: false }
const active: ShareStatus = { ...noLink, active: true }
const share = (token: string): CreatedShare => ({
  token,
  url: `https://example.org/share/${token}`,
  createdAt: '2026-09-13T10:00:00.000Z',
  includeGrades: false,
})

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function open(state: SyncState = { kind: 'synced', savedAt: '2026-09-13T10:00:00.000Z' }, linked = true) {
  mocks.state = state
  mocks.linked = linked ? 'plan-a' : null
  const dialog = (isOpen: boolean) => <ShareDialog open={isOpen} onOpenChange={() => {}} />
  const { rerender } = render(dialog(true))
  return { user: userEvent.setup(), show: (isOpen: boolean) => rerender(dialog(isOpen)) }
}

const button = (name: string) => screen.findByRole('button', { name })
const confirmIn = async (title: string, name: string) =>
  within(await screen.findByRole('alertdialog', { name: title })).getByRole('button', { name })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.status.mockResolvedValue(noLink)
  mocks.create.mockResolvedValue(share('one'))
  mocks.revoke.mockResolvedValue(undefined)
})

describe('ShareDialog for a signed-in student', () => {
  it('creates the first link without asking and moves focus to it', async () => {
    const { user } = open()
    await user.click(await button('Link erstellen'))
    const link = await screen.findByLabelText('Link zum Teilen')
    expect(link).toHaveValue('https://example.org/share/one')
    expect(link).toHaveAccessibleDescription(/wird nur jetzt angezeigt/)
    await waitFor(() => expect(link).toHaveFocus())
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith('plan-a')
  })

  it('asks before a new link replaces the active one', async () => {
    mocks.status.mockResolvedValue(active)
    const { user } = open()
    await user.click(await button('Neuen Link erstellen'))
    await user.click(await confirmIn('Neuen Link erstellen?', 'Abbrechen'))
    expect(mocks.create).not.toHaveBeenCalled()

    await user.click(await button('Neuen Link erstellen'))
    await user.click(await confirmIn('Neuen Link erstellen?', 'Neuen Link erstellen'))
    const link = await screen.findByLabelText('Link zum Teilen')
    await waitFor(() => expect(link).toHaveFocus())
  })

  it('offers to copy again after the link was replaced', async () => {
    const { user } = open()
    await user.click(await button('Link erstellen'))
    await user.click(await button('Kopieren'))
    expect(await button('Kopiert')).toBeInTheDocument()

    mocks.create.mockResolvedValue(share('two'))
    await user.click(await button('Neuen Link erstellen'))
    await user.click(await confirmIn('Neuen Link erstellen?', 'Neuen Link erstellen'))
    await waitFor(() =>
      expect(screen.getByLabelText('Link zum Teilen')).toHaveValue('https://example.org/share/two'),
    )
    expect(await button('Kopieren')).toBeInTheDocument()
  })

  it('turns the link off after asking and moves focus to the result', async () => {
    mocks.status.mockResolvedValue(active)
    const { user } = open()
    await user.click(await button('Link deaktivieren'))
    await user.click(await confirmIn('Link deaktivieren?', 'Link deaktivieren'))
    await waitFor(() =>
      expect(screen.getByText('Für diesen Plan gibt es keinen aktiven Link.')).toHaveFocus(),
    )
    expect(mocks.revoke).toHaveBeenCalledExactlyOnceWith('plan-a')
  })

  it('offers another try instead of a dead button when the status cannot be loaded', async () => {
    mocks.status.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { user } = open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Der Status des Links konnte nicht geladen')
    expect(screen.queryByRole('button', { name: 'Link erstellen' })).not.toBeInTheDocument()
    await user.click(await button('Erneut versuchen'))
    expect(await button('Link erstellen')).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('ignores the late answer of an earlier opening', async () => {
    const late = deferred<CreatedShare>()
    mocks.create.mockReturnValueOnce(late.promise)
    const { user, show } = open()
    await user.click(await button('Link erstellen'))
    show(false)
    show(true)
    expect(await button('Link erstellen')).toBeEnabled()
    late.resolve(share('late'))
    await late.promise
    await waitFor(() => expect(mocks.status).toHaveBeenCalledTimes(2))
    expect(screen.queryByLabelText('Link zum Teilen')).not.toBeInTheDocument()
  })
})

describe('ShareDialog while the plan is not in the account', () => {
  it('offers to save it', async () => {
    const { user } = open({ kind: 'no_account_plan' }, false)
    await user.click(await button('Im Konto sichern'))
    expect(mocks.uploadLocal).toHaveBeenCalledOnce()
  })

  it('names the plan limit and offers no button that cannot work', async () => {
    open({ kind: 'no_account_plan', limitReached: true }, false)
    expect(await screen.findByRole('alert')).toHaveTextContent('kein Platz für einen weiteren Plan')
    expect(screen.queryByRole('button', { name: 'Im Konto sichern' })).not.toBeInTheDocument()
  })

  it('says that saving failed and offers another try', async () => {
    const { user } = open({ kind: 'error' }, false)
    expect(await screen.findByRole('alert')).toHaveTextContent('konnte gerade nicht im Konto gespeichert')
    await user.click(await button('Erneut versuchen'))
    expect(mocks.retry).toHaveBeenCalledOnce()
  })

  it('only shows that the account is loading', async () => {
    open({ kind: 'loading' }, true)
    expect(await screen.findByRole('status')).toHaveTextContent('Wird geladen')
    expect(screen.queryByText(/Sichere deinen Plan zuerst/)).not.toBeInTheDocument()
  })
})
