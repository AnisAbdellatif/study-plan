import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n/index.ts'
import type { AdminUser } from '../lib/api.ts'
import { PlanLimitDialog, PlanLimitSection } from './admin-plan-limits.tsx'

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const account = (id: string, overrides: Partial<AdminUser> = {}): AdminUser => ({
  id,
  email: `${id}@example.org`,
  emailVerified: true,
  role: 'user',
  createdAt: '2026-09-01T10:00:00Z',
  lastActiveAt: null,
  plans: 1,
  planLimit: null,
  unlimitedChat: false,
  activeShares: 0,
  reminders: false,
  ...overrides,
})

beforeEach(async () => {
  await i18n.changeLanguage('de')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('global plan limit', () => {
  it('loads again after a failure and saves with the right plural', async () => {
    let online = false
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (!online) return respond({ error: 'internal' }, 500)
      return respond(init?.method === 'PUT' ? JSON.parse(String(init.body)) : { maxPlansPerUser: 4 })
    })
    const user = userEvent.setup()
    render(<PlanLimitSection onChanged={vi.fn()} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Die Einstellung ließ sich nicht laden.')
    online = true
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    const input = await screen.findByLabelText('Standardlimit')
    expect(input).toHaveValue(4)
    expect(screen.getByRole('region', { name: 'Pläne pro Konto' })).toHaveFocus()

    await user.clear(input)
    await user.type(input, '1')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Gespeichert: 1 Plan pro Konto.')
  })
})

describe('plan limit of one account', () => {
  it('keeps the typed number when the default limit arrives late', async () => {
    const user = userEvent.setup()
    const student = account('u')
    const props = { user: student, onClose: vi.fn(), onSaved: vi.fn() }
    const { rerender } = render(<PlanLimitDialog {...props} defaultLimit={null} />)

    await user.click(await screen.findByRole('radio', { name: 'Eigenes Limit:' }))
    const input = screen.getByLabelText('Anzahl Pläne')
    await user.clear(input)
    await user.type(input, '9')
    rerender(<PlanLimitDialog {...props} defaultLimit={4} />)

    expect(input).toHaveValue(9)
    expect(screen.getByRole('radio', { name: 'Eigenes Limit:' })).toBeChecked()
  })

  it('leaves the next dialog alone when the answer for the closed one arrives', async () => {
    let answer = (_response: Response) => {}
    vi.spyOn(globalThis, 'fetch').mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onSaved = vi.fn()
    const props = { defaultLimit: 4, onClose, onSaved }
    const { rerender } = render(<PlanLimitDialog {...props} user={account('u')} />)
    await user.click(await screen.findByRole('button', { name: 'Speichern' }))

    rerender(<PlanLimitDialog {...props} user={account('v')} />)
    expect(await screen.findByRole('dialog', { name: 'Planlimit für v@example.org' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled()
    answer(respond({ planLimit: null }))

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says that no limit applies to admins', async () => {
    const props = { defaultLimit: 4, onClose: vi.fn(), onSaved: vi.fn() }
    const { rerender } = render(<PlanLimitDialog {...props} user={account('u')} />)
    await screen.findByRole('dialog')
    expect(screen.queryByText(/Für Admins gilt kein Planlimit/)).not.toBeInTheDocument()
    rerender(<PlanLimitDialog {...props} user={account('a', { role: 'admin' })} />)
    expect(screen.getByText(/Für Admins gilt kein Planlimit/)).toBeInTheDocument()
  })
})
