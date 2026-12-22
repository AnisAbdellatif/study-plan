import {
  type CalendarDisplay,
  type CalendarEvent,
  type CalendarFeedView,
  type CalendarOverview,
  type CalendarSelection,
  type CalendarSourceView,
  calendarDisplaySchema,
  calendarSelectionSchema,
} from '@study-plan/shared'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n/index.ts'
import { createAppRouter } from '../router.tsx'
import { createGuestStore, GuestStoreContext } from '../store/guest-store.ts'

const session = vi.hoisted(() => ({
  failed: false,
  retry: vi.fn(),
  userId: 'u1',
  changed: new Set<() => void>(),
}))

vi.mock('../components/account-sync.tsx', async (importOriginal) => {
  const { useSyncExternalStore } = await import('react')
  const subscribe = (listener: () => void) => {
    session.changed.add(listener)
    return () => session.changed.delete(listener)
  }
  return {
    ...(await importOriginal<typeof import('../components/account-sync.tsx')>()),
    useAccountSync: () => {
      const id = useSyncExternalStore(subscribe, () => session.userId)
      return {
        user: session.failed ? null : { id, email: 'studi@example.org', role: 'user' },
        state: { kind: 'no_account_plan' },
        sessionPending: false,
        sessionFailed: session.failed,
        retrySession: session.retry,
        sync: { stop: vi.fn(), uploadLocal: vi.fn(), retry: vi.fn(), linkedPlanId: vi.fn(() => null) },
      }
    },
  }
})

/** The session check finds another account, without a sign-out in between. */
const switchUser = (id: string) =>
  act(() => {
    session.userId = id
    for (const listener of session.changed) listener()
  })

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const event = (
  uid: string,
  course: string,
  start: string,
  extra: Partial<CalendarEvent> = {},
): CalendarEvent => {
  const [kind = '', name = course] = course.split(': ')
  return {
    uid,
    course,
    kind,
    name,
    subject: name.replace(/^Übung:? /, ''),
    slot: '2|15:00|16:30',
    start,
    end: start.replace('T13:', 'T14:'),
    location: 'Raum 023',
    description: '',
    cancelled: false,
    ...extra,
  }
}

const MAIN = [
  event('a1', 'Vorlesung: Rechnernetze', '2026-10-13T13:00:00.000Z'),
  event('a2', 'Vorlesung: Rechnernetze', '2026-10-20T13:00:00.000Z', { cancelled: true }),
  event('b1', 'Übung: Übung Rechnernetze', '2026-10-15T13:00:00.000Z', { slot: '4|15:00|16:30' }),
  event('c1', 'Vorlesung: Datenbanksysteme', '2026-10-14T13:00:00.000Z', { slot: '3|15:00|16:30' }),
]
const MINOR = [
  event('m1', 'Vorlesung: Compilerbau', '2026-11-12T09:00:00.000Z', { slot: '4|10:00|11:30' }),
  event('m2', 'Vorlesung: Logik', '2026-11-13T09:00:00.000Z', { slot: '5|10:00|11:30' }),
]

const selection = (input: Partial<CalendarSelection> = {}) => calendarSelectionSchema.parse(input)

const sourceView = (
  id: string,
  label: string | null,
  events: CalendarEvent[] = MAIN,
  chosen: CalendarSelection = selection(),
): CalendarSourceView => ({
  id,
  host: 'studip.uni-hannover.de',
  label,
  status: 'ok',
  error: null,
  lastFetchedAt: '2026-10-13T05:00:00.000Z',
  lastSuccessAt: '2026-10-13T05:00:00.000Z',
  createdAt: '2026-10-13T05:00:00.000Z',
  events,
  selection: chosen,
})

const feedView = (id: string, name: string, sources: string[]): CalendarFeedView => ({
  id,
  name,
  sources,
  subjects: null,
  url: `https://study-plan.de/calendar/${id}/AAAAAAAAAAAAAAAAAAAAAA.ics`,
  createdAt: '2026-10-13T05:00:00.000Z',
})

const connected = (
  sources: CalendarSourceView[] = [sourceView('s1', null)],
  feeds: CalendarFeedView[] = sources.map((source, index) =>
    feedView(`f${index + 1}`, source.label ?? 'Stundenplan', [source.id]),
  ),
): CalendarOverview => ({
  sources,
  display: calendarDisplaySchema.parse({}),
  changes: [
    {
      kind: 'cancelled',
      sourceId: 's1',
      uid: 'a2',
      subject: 'Rechnernetze',
      course: 'Vorlesung: Rechnernetze',
      start: '2026-10-20T13:00:00.000Z',
      end: '2026-10-20T14:30:00.000Z',
      detectedAt: '2026-10-13T05:00:00.000Z',
    },
  ],
  feeds,
  allowedHosts: ['studip.uni-hannover.de'],
  refreshMinutes: 60,
  maxSources: 4,
})

const EMPTY: CalendarOverview = {
  sources: [],
  display: null,
  changes: [],
  feeds: [],
  allowedHosts: ['studip.uni-hannover.de'],
  refreshMinutes: 60,
  maxSources: 4,
}

const TWO_LINKS = () =>
  connected([
    sourceView('s1', null, MAIN, selection({ subjects: { Rechnernetze: { color: 'royalblue' } } })),
    sourceView('s2', 'Zweitfach', MINOR, selection({ subjects: { Compilerbau: { color: 'tomato' } } })),
  ])

function mockApi(initial: CalendarOverview) {
  const savedSelections: { source: string; selection: CalendarSelection; base: CalendarSelection }[] = []
  const savedDisplays: { display: CalendarDisplay; base: CalendarDisplay }[] = []
  const createdFeeds: { name: string; sources: string[]; subjects: string[] | null }[] = []
  let current = initial
  /** What happens to requests of a method and path, e.g. a failure; the usual answer without one. */
  const intercept = new Map<string, () => Promise<Response> | Response>()
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = () => JSON.parse(String(init?.body))
    const special = intercept.get(`${method} ${url}`)
    if (special) return special()
    if (url === '/api/calendar' && method === 'GET') return respond(current)
    if (url === '/api/calendar/sources' && method === 'POST') {
      const { url: link, label } = body() as { url: string; label?: string }
      if (!link.startsWith('https://studip.uni-hannover.de/'))
        return respond({ error: 'host_not_allowed' }, 400)
      if (link.endsWith('/kaputt')) return respond({ error: 'fetch_failed', reason: 'not_found' }, 422)
      if (link.endsWith('/doppelt')) return respond({ error: 'duplicate' }, 409)
      const id = `s${current.sources.length + 1}`
      const events = current.sources.length === 0 ? MAIN : MINOR
      current = connected(
        [...current.sources, sourceView(id, label ?? null, events)],
        [...current.feeds, feedView(`f${current.feeds.length + 1}`, label ?? 'Stundenplan', [id])],
      )
      return respond(current, 201)
    }
    const selectionPath = /^\/api\/calendar\/sources\/([^/]+)\/selection$/.exec(url)
    if (selectionPath && method === 'PUT') {
      const { base, ...chosen } = body()
      savedSelections.push({ source: selectionPath[1] ?? '', selection: chosen, base })
      return respond(chosen)
    }
    if (url === '/api/calendar/display' && method === 'PUT') {
      const { base, ...display } = body()
      savedDisplays.push({ display, base })
      return respond(display)
    }
    const sourcePath = /^\/api\/calendar\/sources\/([^/]+)$/.exec(url)
    if (sourcePath && method === 'DELETE') {
      const sources = current.sources.filter((source) => source.id !== sourcePath[1])
      const feeds = current.feeds.filter((feed) => feed.sources[0] !== sourcePath[1])
      current = sources.length > 0 ? connected(sources, feeds) : EMPTY
      return respond(current)
    }
    if (url === '/api/calendar/refresh' && method === 'POST') return respond(current)
    if (url.startsWith('/api/calendar/feeds/') && method === 'DELETE')
      return new Response(null, { status: 204 })
    if (url === '/api/calendar/feeds' && method === 'POST') {
      const created = body() as { name: string; sources: string[]; subjects: string[] | null }
      createdFeeds.push(created)
      return respond(
        {
          ...feedView(`f${current.feeds.length + 1}`, created.name, created.sources),
          subjects: created.subjects,
        },
        201,
      )
    }
    return respond({ error: 'not_found' }, 404)
  })
  return { savedSelections, savedDisplays, createdFeeds, intercept }
}

function renderCalendar() {
  render(
    <GuestStoreContext.Provider value={createGuestStore(window.localStorage)}>
      <RouterProvider router={createAppRouter(createMemoryHistory({ initialEntries: ['/calendar'] }))} />
    </GuestStoreContext.Provider>,
  )
  return userEvent.setup()
}

beforeEach(async () => {
  window.localStorage.clear()
  await i18n.changeLanguage('de')
})

afterEach(() => {
  session.failed = false
  session.userId = 'u1'
  vi.restoreAllMocks()
})

describe('calendar page', () => {
  it('connects a Stud.IP link and shows its feed and subjects, without tabs for one link', async () => {
    mockApi(EMPTY)
    const user = renderCalendar()
    expect(await screen.findByRole('heading', { level: 1, name: 'Stundenplan-Kalender' })).toBeInTheDocument()

    const input = await screen.findByLabelText('Adresse deines Stud.IP-Kalenders')
    await user.type(input, 'https://evil.example/dispatch.php/ical/index/Ab12')
    await user.click(screen.getByRole('button', { name: 'Verbinden' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Möglich ist: studip.uni-hannover.de')

    await user.clear(input)
    await user.type(input, 'https://studip.uni-hannover.de/dispatch.php/ical/index/kaputt')
    await user.click(screen.getByRole('button', { name: 'Verbinden' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Adresse gilt nicht mehr.')

    await user.clear(input)
    await user.type(input, 'https://studip.uni-hannover.de/dispatch.php/ical/index/Ab12Cd34')
    await user.click(screen.getByRole('button', { name: 'Verbinden' }))

    expect(
      await screen.findByRole('heading', { name: 'Deine Stud.IP-Verbindungen (1/4)' }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Abo-Adresse für Stundenplan')).toHaveValue(
      'https://study-plan.de/calendar/f1/AAAAAAAAAAAAAAAAAAAAAA.ics',
    )
    expect(screen.getByRole('link', { name: 'Abonnieren' })).toHaveAttribute(
      'href',
      'webcal://study-plan.de/calendar/f1/AAAAAAAAAAAAAAAAAAAAAA.ics',
    )
    expect(screen.getByText('Alle Fächer · 4 Termine')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.getByText('2 von 2 Fächern ausgewählt · 4 Termine')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Rechnernetze in den Kalendern' })).toBeChecked()
    expect(screen.getByText('So heißt ein Termin: Rechnernetze · Vorlesung')).toBeInTheDocument()
  })

  it('saves a link’s choices shortly after they change and updates titles and counts at once', async () => {
    const { savedSelections } = mockApi(connected())
    const user = renderCalendar()
    await user.click(await screen.findByRole('checkbox', { name: 'Datenbanksysteme in den Kalendern' }))
    expect(screen.getByText('Alle Fächer · 3 Termine')).toBeInTheDocument()

    const [shortName] = screen.getAllByLabelText('Kurzer Name')
    if (!shortName) throw new Error('no short name field')
    await user.type(shortName, 'RN')
    expect(screen.getByText('So heißt ein Termin: RN · Vorlesung')).toBeInTheDocument()

    await waitFor(
      () => expect(savedSelections.at(-1)?.selection.subjects.Rechnernetze?.shortName).toBe('RN'),
      { timeout: 2000 },
    )
    expect(savedSelections.at(-1)).toMatchObject({
      source: 's1',
      selection: { excludedSubjects: ['Datenbanksysteme'] },
    })
    expect(await screen.findByText('Gespeichert')).toBeInTheDocument()
  })

  it('adds a second link with a name and its own calendar', async () => {
    mockApi(connected())
    const user = renderCalendar()
    await user.click(await screen.findByRole('button', { name: 'Verbindung hinzufügen' }))
    const input = screen.getByLabelText('Adresse deines Stud.IP-Kalenders')
    await user.type(input, 'https://studip.uni-hannover.de/dispatch.php/ical/index/doppelt')
    await user.click(screen.getByRole('button', { name: 'Verbinden' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Diese Stud.IP-Verbindung hast du schon hinzugefügt.',
    )

    await user.clear(input)
    await user.type(input, 'https://studip.uni-hannover.de/dispatch.php/ical/index/Zw34Xy56')
    await user.type(screen.getByLabelText('Name (optional)'), 'Zweitfach')
    await user.click(screen.getByRole('button', { name: 'Verbinden' }))
    expect(
      await screen.findByRole('heading', { name: 'Deine Stud.IP-Verbindungen (2/4)' }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Abo-Adresse für Zweitfach')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Zweitfach/ })).toBeInTheDocument()
  })

  it('manages each link’s subjects in its own tab', async () => {
    const { savedSelections } = mockApi(TWO_LINKS())
    const user = renderCalendar()
    const tabs = await screen.findByRole('tablist', { name: 'Stud.IP-Verbindungen' })
    const [first, second] = within(tabs).getAllByRole('tab')
    if (!first || !second) throw new Error('no tabs')
    expect(first).toHaveAttribute('aria-selected', 'true')
    expect(first).toHaveTextContent('Verbindung 12/2')
    expect(second).toHaveTextContent('Zweitfach2/2')
    expect(screen.getByRole('checkbox', { name: 'Rechnernetze in den Kalendern' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Compilerbau in den Kalendern' })).not.toBeInTheDocument()

    await user.click(second)
    expect(second).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('checkbox', { name: 'Rechnernetze in den Kalendern' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: 'Logik in den Kalendern' }))
    expect(second).toHaveTextContent('Zweitfach1/2')
    expect(first).toHaveTextContent('Verbindung 12/2')
    await waitFor(() => expect(savedSelections.at(-1)?.source).toBe('s2'), { timeout: 2000 })
    expect(savedSelections.at(-1)?.selection.excludedSubjects).toEqual(['Logik'])
    expect(savedSelections.some((saved) => saved.source === 's1')).toBe(false)

    // Arrow keys move between tabs.
    second.focus()
    await user.keyboard('{ArrowLeft}')
    expect(first).toHaveAttribute('aria-selected', 'true')
    expect(first).toHaveFocus()

    // Home and End jump to the first and last tab.
    await user.keyboard('{End}')
    expect(second).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Home}')
    expect(first).toHaveAttribute('aria-selected', 'true')
  })

  it('saves pending changes when leaving the page instead of dropping them', async () => {
    const { savedSelections } = mockApi(connected())
    const user = renderCalendar()
    await user.click(await screen.findByRole('checkbox', { name: 'Datenbanksysteme in den Kalendern' }))
    expect(savedSelections).toHaveLength(0)

    await user.click(screen.getByRole('link', { name: /Zum Studienplan/ }))
    await waitFor(() => expect(savedSelections).toHaveLength(1))
    expect(savedSelections[0]?.selection.excludedSubjects).toEqual(['Datenbanksysteme'])
  })

  it('moves a course to another subject and back', async () => {
    const { savedSelections } = mockApi(connected())
    const user = renderCalendar()
    // Subjects are sorted: Datenbanksysteme first, with its one course.
    const [moveDatabases] = await screen.findAllByRole('button', { name: 'Fach ändern' })
    if (!moveDatabases) throw new Error('no move button')
    await user.click(moveDatabases)
    let dialog = await screen.findByRole('dialog', { name: 'Fach für „Vorlesung: Datenbanksysteme“' })
    expect(within(dialog).getByRole('button', { name: 'Übernehmen' })).toBeDisabled()
    await user.click(within(dialog).getByRole('radio', { name: 'Rechnernetze' }))
    await user.click(within(dialog).getByRole('button', { name: 'Übernehmen' }))

    expect(
      screen.queryByRole('checkbox', { name: 'Datenbanksysteme in den Kalendern' }),
    ).not.toBeInTheDocument()
    expect(screen.getByText('In Stud.IP: Datenbanksysteme')).toBeInTheDocument()
    expect(screen.getByText('1 von 1 Fächern ausgewählt · 4 Termine')).toBeInTheDocument()
    await waitFor(
      () =>
        expect(savedSelections.at(-1)?.selection.courseSubjects).toEqual({
          'Vorlesung: Datenbanksysteme': 'Rechnernetze',
        }),
      { timeout: 2000 },
    )

    // Back to the subject Stud.IP gives it: no entry needed any more.
    const movedRow = screen.getByText('In Stud.IP: Datenbanksysteme').closest('div')
    if (!movedRow) throw new Error('no moved course')
    await user.click(within(movedRow).getByRole('button', { name: 'Fach ändern' }))
    dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Datenbanksysteme (wie in Stud.IP)')
    await user.click(within(dialog).getByRole('radio', { name: /^Datenbanksysteme/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Übernehmen' }))
    expect(
      await screen.findByRole('checkbox', { name: 'Datenbanksysteme in den Kalendern' }),
    ).toBeInTheDocument()
    await waitFor(() => expect(savedSelections.at(-1)?.selection.courseSubjects).toEqual({}), {
      timeout: 2000,
    })
  })

  it('merges a subject into a new one, which gets a colour', async () => {
    const { savedSelections } = mockApi(connected())
    const user = renderCalendar()
    const [, mergeNetworks] = await screen.findAllByRole('button', { name: 'Zusammenführen' })
    if (!mergeNetworks) throw new Error('no merge button')
    await user.click(mergeNetworks)
    const dialog = await screen.findByRole('dialog', {
      name: '„Rechnernetze“ mit einem anderen Fach zusammenführen',
    })
    await user.click(within(dialog).getByRole('radio', { name: 'Neues Fach:' }))
    await user.type(within(dialog).getByLabelText('Name des neuen Fachs'), 'Netze')
    await user.click(within(dialog).getByRole('button', { name: 'Übernehmen' }))

    expect(await screen.findByRole('checkbox', { name: 'Netze in den Kalendern' })).toBeInTheDocument()
    await waitFor(() => expect(savedSelections.at(-1)?.selection.subjects.Netze?.color).toBeDefined(), {
      timeout: 2000,
    })
    expect(savedSelections.at(-1)?.selection.courseSubjects).toEqual({
      'Vorlesung: Rechnernetze': 'Netze',
      'Übung: Übung Rechnernetze': 'Netze',
    })
  })

  it('takes a custom colour next to the presets', async () => {
    const { savedSelections } = mockApi(connected())
    renderCalendar()
    const [custom] = await screen.findAllByLabelText('Eigene Farbe')
    if (!custom) throw new Error('no colour input')
    fireEvent.change(custom, { target: { value: '#1e90ff' } })
    await waitFor(
      () => expect(savedSelections.at(-1)?.selection.subjects.Datenbanksysteme?.color).toBe('#1e90ff'),
      { timeout: 2000 },
    )
  })

  it('makes calendars that mix links', async () => {
    const { createdFeeds } = mockApi(TWO_LINKS())
    const user = renderCalendar()
    // Each link has a calendar of its own.
    expect(await screen.findByLabelText('Abo-Adresse für Zweitfach')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Alle Verbindungen in einem Kalender' }))
    await waitFor(() =>
      expect(createdFeeds).toEqual([{ name: 'Alle Verbindungen', sources: ['s1', 's2'], subjects: null }]),
    )
    expect(await screen.findByText('Alle Fächer · 6 Termine')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Alle Verbindungen in einem Kalender' }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Kalender hinzufügen' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Name'), 'Nur Compilerbau')
    await user.click(within(dialog).getByRole('checkbox', { name: /Verbindung 1/ }))
    await user.click(within(dialog).getByRole('radio', { name: 'Nur diese Fächer:' }))
    expect(within(dialog).queryByRole('checkbox', { name: /Rechnernetze/ })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('checkbox', { name: /Compilerbau/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await waitFor(() =>
      expect(createdFeeds.at(-1)).toEqual({
        name: 'Nur Compilerbau',
        sources: ['s2'],
        subjects: ['Compilerbau'],
      }),
    )
  })

  it('offers no further link at the limit', async () => {
    mockApi(connected(['s1', 's2', 's3', 's4'].map((id) => sourceView(id, null))))
    renderCalendar()
    expect(await screen.findByText('Mehr als 4 Stud.IP-Verbindungen gehen nicht.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Verbindung hinzufügen' })).not.toBeInTheDocument()
  })

  it('lists recent changes', async () => {
    mockApi(connected())
    renderCalendar()
    const heading = await screen.findByRole('heading', { name: 'Letzte Änderungen' })
    const list = heading.parentElement?.querySelector('ul')
    if (!list) throw new Error('no change list')
    expect(within(list).getByText('Entfällt')).toBeInTheDocument()
    expect(within(list).getByText('Vorlesung: Rechnernetze')).toBeInTheDocument()
  })

  it('keeps a change that could not be saved, says so and saves it on request', async () => {
    const { savedSelections, savedDisplays, intercept } = mockApi(connected())
    const failure = () => respond({ error: 'unknown' }, 500)
    intercept.set('PUT /api/calendar/sources/s1/selection', failure)
    const user = renderCalendar()
    const databases = await screen.findByRole('checkbox', { name: 'Datenbanksysteme in den Kalendern' })
    await user.click(databases)
    expect(await screen.findByRole('alert', {}, { timeout: 2000 })).toHaveTextContent(
      'Speichern fehlgeschlagen.',
    )
    // Something else that is saved does not hide it.
    await user.click(screen.getByRole('checkbox', { name: /Farbpunkt vor den Titel/ }))
    await waitFor(() => expect(savedDisplays).toHaveLength(1), { timeout: 2000 })
    expect(savedDisplays[0]).toMatchObject({ display: { colorDots: true }, base: { colorDots: false } })
    expect(screen.getByRole('alert')).toHaveTextContent('Speichern fehlgeschlagen.')
    expect(screen.queryByText('Gespeichert')).not.toBeInTheDocument()
    expect(databases).not.toBeChecked()

    intercept.clear()
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByText('Gespeichert')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Fächer und Termine' })).toHaveFocus()
    expect(savedSelections).toHaveLength(1)
    expect(savedSelections[0]?.selection.excludedSubjects).toEqual(['Datenbanksysteme'])
    expect(savedSelections[0]?.base.excludedSubjects).toEqual([])
  })

  it('saves waiting changes before syncing and keeps those made meanwhile', async () => {
    const { savedSelections, intercept } = mockApi(connected())
    let answer = () => {}
    let savedFirst = -1
    intercept.set('POST /api/calendar/refresh', () => {
      savedFirst = savedSelections.length
      return new Promise((resolve) => {
        answer = () => resolve(respond(connected()))
      })
    })
    const user = renderCalendar()
    await user.click(await screen.findByRole('checkbox', { name: 'Datenbanksysteme in den Kalendern' }))
    await user.click(screen.getByRole('button', { name: 'Jetzt abgleichen' }))
    await waitFor(() => expect(savedFirst).toBe(1))
    await user.click(screen.getByRole('checkbox', { name: 'Rechnernetze in den Kalendern' }))
    answer()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Jetzt abgleichen' })).toBeEnabled())
    expect(screen.getByRole('checkbox', { name: 'Rechnernetze in den Kalendern' })).not.toBeChecked()
    await waitFor(() => expect(savedSelections).toHaveLength(2), { timeout: 2000 })
    expect(savedSelections[1]?.selection.excludedSubjects).toContain('Rechnernetze')
  })

  it('saves waiting changes at once when the tab is closed, with requests that outlive it', async () => {
    const { savedSelections, savedDisplays } = mockApi(connected())
    const user = renderCalendar()
    await user.click(await screen.findByRole('checkbox', { name: 'Datenbanksysteme in den Kalendern' }))
    await user.click(screen.getByRole('checkbox', { name: /Farbpunkt vor den Titel/ }))
    expect(savedSelections).toHaveLength(0)
    window.dispatchEvent(new Event('pagehide'))
    expect(savedSelections).toHaveLength(1)
    expect(savedDisplays).toHaveLength(1)
    const saves = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(saves.map(([, init]) => init?.keepalive)).toEqual([true, true])
  })

  it('removes a connection by name and moves the focus on', async () => {
    mockApi(TWO_LINKS())
    const user = renderCalendar()
    await user.click(await screen.findByRole('button', { name: '„Zweitfach“ entfernen' }))
    let dialog = await screen.findByRole('alertdialog', { name: 'Stud.IP-Verbindung „Zweitfach“ entfernen?' })
    await user.click(within(dialog).getByRole('button', { name: 'Entfernen' }))
    const heading = await screen.findByRole('heading', { name: 'Deine Stud.IP-Verbindungen (1/4)' })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.queryByLabelText('Abo-Adresse für Zweitfach')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '„Verbindung 1“ entfernen' }))
    dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Entfernen' }))
    expect(await screen.findByRole('button', { name: 'Verbinden' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it('moves the focus into the connection forms and back to their buttons', async () => {
    mockApi(connected())
    const user = renderCalendar()
    await user.click(await screen.findByRole('button', { name: '„Verbindung 1“ ändern' }))
    expect(screen.getByLabelText('Adresse deines Stud.IP-Kalenders')).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(screen.getByRole('button', { name: '„Verbindung 1“ ändern' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Verbindung hinzufügen' }))
    await user.type(
      screen.getByLabelText('Adresse deines Stud.IP-Kalenders'),
      'https://studip.uni-hannover.de/dispatch.php/ical/index/Zw34Xy56',
    )
    await user.click(screen.getByRole('button', { name: 'Verbinden' }))
    expect(await screen.findByRole('button', { name: '„Verbindung 2“ ändern' })).toHaveFocus()
  })

  it('moves the focus on when a calendar is deleted or a course gets another subject', async () => {
    mockApi(TWO_LINKS())
    const user = renderCalendar()
    await user.click(await screen.findByRole('button', { name: 'Aktionen für Zweitfach' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Löschen' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Löschen' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Deine Kalender' })).toHaveFocus())
    expect(await screen.findByText('„Zweitfach“ ist gelöscht.')).toBeInTheDocument()

    const [mergeDatabases] = screen.getAllByRole('button', { name: 'Zusammenführen' })
    if (!mergeDatabases) throw new Error('no merge button')
    await user.click(mergeDatabases)
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('radio', { name: 'Rechnernetze' }))
    await user.click(within(dialog).getByRole('button', { name: 'Übernehmen' }))
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: 'Rechnernetze in den Kalendern' })).toHaveFocus(),
    )
    expect(await screen.findByText('Jetzt im Fach „Rechnernetze“.')).toBeInTheDocument()
  })

  it('keeps changes made while a calendar per subject is added', async () => {
    const { intercept, createdFeeds } = mockApi(connected())
    const answers: (() => void)[] = []
    let created = 0
    intercept.set('POST /api/calendar/feeds', () => {
      created += 1
      const feed = { ...feedView(`n${created}`, `Neu ${created}`, ['s1']), subjects: ['x'] }
      return new Promise((resolve) => answers.push(() => resolve(respond(feed, 201))))
    })
    const user = renderCalendar()
    await user.click(await screen.findByRole('button', { name: 'Einen Kalender pro Fach' }))
    await user.click(screen.getByRole('button', { name: 'Aktionen für Stundenplan' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Löschen' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Löschen' }))
    await waitFor(() =>
      expect(screen.queryByLabelText('Abo-Adresse für Stundenplan')).not.toBeInTheDocument(),
    )
    answers[0]?.()
    expect(await screen.findByLabelText('Abo-Adresse für Neu 1')).toBeInTheDocument()
    await waitFor(() => expect(answers).toHaveLength(2))
    answers[1]?.()
    expect(await screen.findByLabelText('Abo-Adresse für Neu 2')).toBeInTheDocument()
    expect(screen.queryByLabelText('Abo-Adresse für Stundenplan')).not.toBeInTheDocument()
    expect(createdFeeds).toEqual([])
  })

  it('shows a single hidden or cancelled date as such and brings the hidden one back', async () => {
    const { savedSelections } = mockApi(
      connected([
        sourceView(
          's1',
          null,
          [
            event('h1', 'Vorlesung: Logik', '2026-10-14T13:00:00.000Z'),
            event('k1', 'Seminar: Blockkurs', '2026-10-15T13:00:00.000Z', { cancelled: true }),
          ],
          selection({ hiddenEvents: ['h1'] }),
        ),
      ]),
    )
    const user = renderCalendar()
    const hidden = await screen.findByRole('checkbox', { name: /14\. Okt/ })
    expect(hidden).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /15\. Okt.*entfällt/ })).toBeChecked()
    await user.click(hidden)
    expect(hidden).toBeChecked()
    await waitFor(() => expect(savedSelections.at(-1)?.selection.hiddenEvents).toEqual([]), { timeout: 2000 })
  })

  it('shows the ends in the change list when only the end moved', async () => {
    const moved = {
      kind: 'moved' as const,
      sourceId: 's1',
      uid: 'a1',
      subject: 'Rechnernetze',
      course: 'Vorlesung: Rechnernetze',
      start: '2026-10-13T13:00:00.000Z',
      end: '2026-10-13T15:00:00.000Z',
      previousStart: '2026-10-13T13:00:00.000Z',
      previousEnd: '2026-10-13T14:30:00.000Z',
      detectedAt: '2026-10-13T05:00:00.000Z',
    }
    mockApi({ ...connected(), changes: [moved] })
    renderCalendar()
    expect(await screen.findByText(/^vorher .*15:00–16:30$/)).toBeInTheDocument()
    expect(screen.getByText(/15:00–17:00$/)).toBeInTheDocument()
  })

  describe('when another account is signed in while the page is open', () => {
    const otherCalendar = (): CalendarOverview => ({
      ...connected([sourceView('s9', null, MINOR)]),
      display: calendarDisplaySchema.parse({ colorDots: true }),
    })
    const requests = (method: string) =>
      vi.mocked(fetch).mock.calls.filter(([, init]) => (init?.method ?? 'GET') === method)
    /** Longer than the delay before a change is saved. */
    const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 700)))

    it('shows that account’s subjects and display options', async () => {
      const { intercept } = mockApi(connected())
      renderCalendar()
      await screen.findByRole('checkbox', { name: 'Rechnernetze in den Kalendern' })
      expect(screen.getByRole('checkbox', { name: /Farbpunkt vor den Titel/ })).not.toBeChecked()
      intercept.set('GET /api/calendar', () => respond(otherCalendar()))
      switchUser('u2')
      expect(await screen.findByRole('checkbox', { name: 'Logik in den Kalendern' })).toBeChecked()
      expect(
        screen.queryByRole('checkbox', { name: 'Rechnernetze in den Kalendern' }),
      ).not.toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: /Farbpunkt vor den Titel/ })).toBeChecked()
    })

    it('drops changes of the last account that were not sent yet', async () => {
      const { intercept } = mockApi(connected())
      const user = renderCalendar()
      await user.click(await screen.findByRole('checkbox', { name: 'Datenbanksysteme in den Kalendern' }))
      await user.click(screen.getByRole('checkbox', { name: /Farbpunkt vor den Titel/ }))
      intercept.set('GET /api/calendar', () => respond(otherCalendar()))
      switchUser('u2')
      window.dispatchEvent(new Event('pagehide'))
      await wait()
      expect(requests('PUT')).toHaveLength(0)
    })

    it('starts nothing for the last account after its running save', async () => {
      const { intercept } = mockApi(connected())
      let answer = () => {}
      intercept.set(
        'PUT /api/calendar/display',
        () =>
          new Promise((resolve) => {
            answer = () => resolve(respond(calendarDisplaySchema.parse({ colorDots: true })))
          }),
      )
      const user = renderCalendar()
      await user.click(await screen.findByRole('checkbox', { name: /Farbpunkt vor den Titel/ }))
      await waitFor(() => expect(requests('PUT')).toHaveLength(1), { timeout: 2000 })
      await user.click(screen.getByRole('checkbox', { name: /Farbpunkt vor den Titel/ }))
      await user.click(screen.getByRole('button', { name: 'Jetzt abgleichen' }))
      intercept.set('GET /api/calendar', () => respond(otherCalendar()))
      switchUser('u2')
      answer()
      await wait()
      expect(requests('PUT')).toHaveLength(1)
      expect(requests('POST')).toHaveLength(0)
    })

    it('ignores a late answer for the last account', async () => {
      const { intercept } = mockApi(connected())
      let answer = () => {}
      intercept.set(
        'POST /api/calendar/refresh',
        () =>
          new Promise((resolve) => {
            answer = () => resolve(respond(connected()))
          }),
      )
      const user = renderCalendar()
      await user.click(await screen.findByRole('button', { name: 'Jetzt abgleichen' }))
      await waitFor(() => expect(requests('POST')).toHaveLength(1))
      intercept.set('GET /api/calendar', () => respond(otherCalendar()))
      switchUser('u2')
      expect(await screen.findByRole('checkbox', { name: 'Logik in den Kalendern' })).toBeInTheDocument()
      answer()
      await wait()
      expect(screen.getByRole('checkbox', { name: 'Logik in den Kalendern' })).toBeInTheDocument()
      expect(
        screen.queryByRole('checkbox', { name: 'Rechnernetze in den Kalendern' }),
      ).not.toBeInTheDocument()
    })
  })

  it('reports no failed save for a link that was removed meanwhile', async () => {
    const { intercept } = mockApi(TWO_LINKS())
    let answer = () => {}
    intercept.set(
      'DELETE /api/calendar/sources/s2',
      () =>
        new Promise((resolve) => {
          answer = () => resolve(respond(connected()))
        }),
    )
    const saved = vi.fn(() => respond({ error: 'not_found' }, 404))
    intercept.set('PUT /api/calendar/sources/s2/selection', saved)
    const user = renderCalendar()
    await user.click(await screen.findByRole('tab', { name: /Zweitfach/ }))
    await user.click(screen.getByRole('button', { name: '„Zweitfach“ entfernen' }))
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Entfernen' }),
    )
    await user.click(await screen.findByRole('checkbox', { name: 'Logik in den Kalendern' }))
    answer()
    expect(
      await screen.findByRole('heading', { name: 'Deine Stud.IP-Verbindungen (1/4)' }),
    ).toBeInTheDocument()
    await waitFor(() => expect(saved).toHaveBeenCalled(), { timeout: 2000 })
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText('Wird gespeichert…')).not.toBeInTheDocument()
  })

  it('offers another try when the calendar or the session cannot be loaded', async () => {
    const { intercept } = mockApi(connected())
    intercept.set('GET /api/calendar', () => respond({ error: 'unknown' }, 500))
    const user = renderCalendar()
    expect(await screen.findByRole('alert')).toHaveTextContent('Dein Kalender ließ sich gerade nicht laden.')
    intercept.clear()
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByRole('heading', { name: 'Deine Kalender' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  })

  it('does not send a student to the sign-in page when only the session check failed', async () => {
    session.failed = true
    mockApi(connected())
    const user = renderCalendar()
    expect(await screen.findByRole('heading', { level: 1, name: 'Stundenplan-Kalender' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Erneut versuchen' }))
    expect(session.retry).toHaveBeenCalled()
  })

  it('is available in English', async () => {
    await i18n.changeLanguage('en')
    mockApi(EMPTY)
    renderCalendar()
    expect(await screen.findByRole('heading', { level: 1, name: 'Timetable calendar' })).toBeInTheDocument()
    expect(await screen.findByLabelText('Address of your Stud.IP calendar')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument()
  })
})
