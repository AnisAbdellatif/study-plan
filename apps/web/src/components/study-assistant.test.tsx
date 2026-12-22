import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n/index.ts'
import { ASSISTANT_CONSENT_KEY, StudyAssistant } from './study-assistant.tsx'
import { forgetOtherConversations } from './study-assistant-store.ts'

const account = vi.hoisted(() => ({ userId: 'u1' as string | null, planId: 'plan-1' }))
const parsedAnswers = vi.hoisted(() => [] as string[])

vi.mock('./chat-markdown.tsx', async (importOriginal) => {
  const { default: ChatMarkdown } = await importOriginal<typeof import('./chat-markdown.tsx')>()
  return {
    default: (props: { children: string }) => {
      parsedAnswers.push(props.children)
      return <ChatMarkdown {...props} />
    },
  }
})

vi.mock('./account-sync.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./account-sync.tsx')>()),
  useAccountSync: () => ({
    user: account.userId ? { id: account.userId, email: 'studi@example.org', role: 'user' } : null,
    state: { kind: 'synced', savedAt: '2026-09-13T10:00:00Z' },
    sessionPending: false,
    sync: { linkedPlanId: () => account.planId },
  }),
}))

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function mockApi(
  answer: (init: RequestInit) => Response | Promise<Response>,
  status: object = { available: true, dailyLimit: 20, remaining: 20 },
) {
  const posted: unknown[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    if (url === '/api/chat/status') return respond(status)
    if (url === '/api/chat' && init?.method === 'POST') {
      posted.push(JSON.parse(String(init.body)))
      return answer(init)
    }
    return respond({ error: 'not_found' }, 404)
  })
  return posted
}

function renderAssistant(onOpenModule = vi.fn()) {
  const rootRoute = createRootRoute({ component: () => <StudyAssistant onOpenModule={onOpenModule} /> })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const { unmount } = render(<RouterProvider router={router} />)
  return { onOpenModule, unmount, user: userEvent.setup() }
}

beforeEach(async () => {
  await i18n.changeLanguage('de')
  window.localStorage.clear()
  forgetOtherConversations(null)
  Object.assign(account, { userId: 'u1', planId: 'plan-1' })
  parsedAnswers.length = 0
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('study assistant', () => {
  it('asks for consent once, sends only the plan id and the conversation, and links the modules it names', async () => {
    const posted = mockApi(() =>
      respond({
        reply: 'Programmieren I (INF-101) wird im Wintersemester angeboten.',
        modules: [{ code: 'INF-101', name: 'Programmieren I' }],
        remaining: 19,
      }),
    )
    const { user, onOpenModule } = renderAssistant()

    await user.click(await screen.findByRole('button', { name: 'Verstanden, Assistent nutzen' }))
    expect(window.localStorage.getItem(ASSISTANT_CONSENT_KEY)).toBe('u1')

    await user.type(screen.getByLabelText('Deine Frage'), 'Wann wird Programmieren I angeboten?')
    await user.click(screen.getByRole('button', { name: 'Senden' }))

    expect(
      await screen.findByText('Programmieren I (INF-101) wird im Wintersemester angeboten.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Heute noch 19 Nachrichten')).toBeInTheDocument()
    expect(posted).toEqual([
      {
        planId: 'plan-1',
        locale: 'de',
        messages: [{ role: 'user', content: 'Wann wird Programmieren I angeboten?' }],
      },
    ])

    await user.click(screen.getByRole('button', { name: 'Programmieren I' }))
    expect(onOpenModule).toHaveBeenCalledWith('INF-101')
  })

  it('renders answers as Markdown without raw HTML, images or unsafe links', async () => {
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, 'u1')
    mockApi(() =>
      respond({
        reply: [
          '### Wahlmodule',
          '',
          '**Wichtig:** zwei Module im Sommer.',
          '',
          '- Robotik (INF-310)',
          '- Bildverarbeitung (INF-320)',
          '',
          '| Modul | LP |',
          '| --- | --- |',
          '| Robotik | 6 |',
          '',
          '[Handbuch](https://example.org/handbuch) [Trick](javascript:alert(1)) <b>roh</b> ![Bild](https://example.org/x.png)',
        ].join('\n'),
        modules: [],
        remaining: 19,
      }),
    )
    const { user } = renderAssistant()

    await user.type(await screen.findByLabelText('Deine Frage'), 'Welche Wahlmodule gibt es?')
    await user.click(screen.getByRole('button', { name: 'Senden' }))

    const log = await screen.findByRole('log')
    expect((await screen.findByText('Wichtig:')).tagName).toBe('STRONG')
    expect(screen.getByText('Wahlmodule').tagName).toBe('P')
    expect(screen.getByText('Bildverarbeitung (INF-320)').tagName).toBe('LI')
    expect(screen.getByRole('cell', { name: '6' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Handbuch' })).toHaveAttribute(
      'href',
      'https://example.org/handbuch',
    )
    expect(screen.queryByRole('link', { name: 'Trick' })).not.toBeInTheDocument()
    expect(screen.getByText('(example.org)')).toBeInTheDocument()
    expect(log.querySelector('b, img')).toBeNull()
  })

  it('shows no countdown for an account without a daily limit', async () => {
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, 'u1')
    mockApi(() => respond({ reply: 'Ja.', modules: [], remaining: null }), {
      available: true,
      dailyLimit: 20,
      unlimited: true,
      remaining: null,
    })
    const { user } = renderAssistant()

    expect(await screen.findByText('Ohne Tageslimit')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Deine Frage'), 'Geht das?')
    await user.click(screen.getByRole('button', { name: 'Senden' }))
    expect(await screen.findByText('Ja.')).toBeInTheDocument()
    expect(screen.getByText('Ohne Tageslimit')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Senden' })).toBeInTheDocument()
  })

  it('explains a used-up daily limit and keeps the question', async () => {
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, 'u1')
    mockApi(() => respond({ error: 'chat_quota_exceeded', dailyLimit: 20 }, 429))
    const { user } = renderAssistant()

    await user.type(await screen.findByLabelText('Deine Frage'), 'Noch eine Frage')
    await user.click(screen.getByRole('button', { name: 'Senden' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Du hast heute alle 20 Nachrichten genutzt.')
    expect(screen.getByLabelText('Deine Frage')).toHaveValue('Noch eine Frage')
  })

  it.each(['1', 'u2'])('asks again when the stored consent (%s) is not this account’s', async (stored) => {
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, stored)
    mockApi(() => respond({}))
    renderAssistant()
    expect(await screen.findByRole('button', { name: 'Verstanden, Assistent nutzen' })).toBeInTheDocument()
  })

  const askQuestion = async (user: ReturnType<typeof userEvent.setup>, question: string) => {
    await user.type(await screen.findByLabelText('Deine Frage'), question)
    await user.click(screen.getByRole('button', { name: 'Senden' }))
  }

  it('keeps conversation and draft when it is closed, per plan, and drops them for another user', async () => {
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, 'u1')
    let answer = (_: Response) => {}
    mockApi(() => new Promise<Response>((resolve) => (answer = resolve)))
    const first = renderAssistant()
    await askQuestion(first.user, 'Frage zu Plan eins')
    await first.user.type(screen.getByLabelText('Deine Frage'), 'Entwurf')
    first.unmount()

    account.planId = 'plan-2'
    const second = renderAssistant()
    expect(await screen.findByLabelText('Deine Frage')).toHaveValue('')
    await act(async () => answer(respond({ reply: 'Späte Antwort', modules: [], remaining: 19 })))
    expect(screen.queryByText('Späte Antwort')).not.toBeInTheDocument()
    expect(screen.queryByText('Frage zu Plan eins')).not.toBeInTheDocument()
    second.unmount()

    account.planId = 'plan-1'
    const third = renderAssistant()
    expect(await screen.findByText('Späte Antwort')).toBeInTheDocument()
    expect(screen.getByText('Frage zu Plan eins')).toBeInTheDocument()
    expect(screen.getByLabelText('Deine Frage')).toHaveValue('Entwurf')
    third.unmount()

    account.userId = null
    const signedOut = renderAssistant()
    await screen.findByRole('link', { name: 'Anmelden' })
    signedOut.unmount()
    account.userId = 'u1'
    renderAssistant()
    expect(await screen.findByLabelText('Deine Frage')).toHaveValue('')
    expect(screen.queryByText('Späte Antwort')).not.toBeInTheDocument()
  })

  it('keeps what was typed while a question failed', async () => {
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, 'u1')
    let answer = (_: Response) => {}
    mockApi(() => new Promise<Response>((resolve) => (answer = resolve)))
    const { user } = renderAssistant()
    await askQuestion(user, 'Erste Frage')
    await user.type(screen.getByLabelText('Deine Frage'), 'Zweite Frage')
    await act(async () => answer(respond({ error: 'internal' }, 500)))
    expect(await screen.findByRole('alert')).toHaveTextContent('Das hat nicht geklappt.')
    expect(screen.getByLabelText('Deine Frage')).toHaveValue('Erste Frage\n\nZweite Frage')
  })

  it('gives up on a running answer when a new conversation starts', async () => {
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, 'u1')
    let signal: AbortSignal | null | undefined
    mockApi(
      (init) =>
        new Promise<Response>((_, reject) => {
          signal = init.signal
          signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
        }),
    )
    const { user } = renderAssistant()
    await askQuestion(user, 'Dauert das lange?')
    await user.click(await screen.findByRole('button', { name: 'Neues Gespräch' }))
    expect(signal?.aborted).toBe(true)
    expect(screen.queryByText('Dauert das lange?')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Deine Frage')).toHaveFocus()
  })

  it('does not parse earlier answers again while typing, and keeps the numbering of a list', async () => {
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, 'u1')
    mockApi(() => respond({ reply: '3. Dritter Schritt', modules: [], remaining: 19 }))
    const { user } = renderAssistant()
    await askQuestion(user, 'Und dann?')
    const item = await screen.findByText('Dritter Schritt')
    await vi.waitFor(() => expect(item.closest('ol')).toHaveAttribute('start', '3'))
    const before = parsedAnswers.length
    await user.type(screen.getByLabelText('Deine Frage'), 'Noch etwas')
    expect(parsedAnswers).toHaveLength(before)
  })

  it('loads the status again on request after an error', async () => {
    window.localStorage.setItem(ASSISTANT_CONSENT_KEY, 'u1')
    mockApi(() => respond({}), {})
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(respond({ error: 'internal' }, 500))
    const { user } = renderAssistant()
    expect(await screen.findByRole('alert')).toHaveTextContent('Der Assistent ließ sich gerade nicht laden.')
    mockApi(() => respond({}))
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByLabelText('Deine Frage')).toBeInTheDocument()
  })
})
