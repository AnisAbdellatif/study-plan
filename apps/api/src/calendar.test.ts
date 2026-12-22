import { readFileSync } from 'node:fs'
import type { CalendarOverview } from '@study-plan/shared'
import { eq, sql } from 'drizzle-orm'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.ts'
import { createAuth } from './auth.ts'
import { encryptSourceUrl } from './calendar/secrets.ts'
import { runCalendarSync } from './calendar/sync.ts'
import { loadConfig } from './config.ts'
import { type DatabaseConnection, openDatabase } from './db/connection.ts'
import { calendar, calendarFeed, calendarSource, user } from './db/schema.ts'
import { createMemoryMailer } from './mail.ts'

/**
 * CI also runs these tests against a real PostgreSQL server (TEST_DATABASE_URL). app.test.ts migrates that database
 * at the same time, so this file gets a database of its own on the server.
 */
async function ownDatabase(name: string): Promise<string> {
  const server = process.env.TEST_DATABASE_URL
  if (!server) return 'pglite://memory'
  const admin = postgres(server, { max: 1 })
  await admin.unsafe(`DROP DATABASE IF EXISTS ${name}`)
  await admin.unsafe(`CREATE DATABASE ${name}`)
  await admin.end()
  const url = new URL(server)
  url.pathname = `/${name}`
  return url.toString()
}

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: await ownDatabase('calendar_test'),
  PUBLIC_URL: 'http://localhost:5173',
  BETTER_AUTH_SECRET: 'test-secret-that-is-long-enough-for-better-auth',
})

const SAMPLE = readFileSync(new URL('./calendar/fixtures/studip-sample.ics', import.meta.url), 'utf8')
const LINK = 'https://studip.uni-hannover.de/dispatch.php/ical/index/Ab12Cd34'
const PASSWORD = 'richtig-langes-passwort'

const SECOND_LINK = 'https://studip.uni-hannover.de/dispatch.php/ical/index/Zw34Xy56'
/** A second Stud.IP calendar: one course of its own, and one date the first calendar has too (same UID). */
const SECOND = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT',
  'UID:compilerbau-1@studip.uni-hannover.de',
  'SUMMARY:Vorlesung: Compilerbau',
  'DTSTART;TZID=Europe/Berlin:20261112T100000',
  'DTEND;TZID=Europe/Berlin:20261112T113000',
  'END:VEVENT',
  'BEGIN:VEVENT',
  `UID:${/UID:(.+)\r\n/.exec(SAMPLE)?.[1]}`,
  'SUMMARY:sonstige: Begrüßung Erstsemester Bachelor Informatik und Technische Informatik',
  'DTSTART;TZID=Europe/Berlin:20261009T140000',
  'DTEND;TZID=Europe/Berlin:20261009T160000',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')

/** What the fake Stud.IP answers next, and which links it was asked for. The second link has its own calendar. */
const upstream = {
  body: SAMPLE,
  status: 200,
  requested: [] as string[],
  /** What happens while the next request is on its way. */
  during: null as (() => Promise<unknown>) | null,
}
const fetcher = async (url: string) => {
  upstream.requested.push(url)
  const during = upstream.during
  upstream.during = null
  await during?.()
  return new Response(url === SECOND_LINK ? SECOND : upstream.body, { status: upstream.status })
}

const mailer = createMemoryMailer()
let connection: DatabaseConnection
let app: ReturnType<typeof createApp>

beforeAll(async () => {
  connection = await openDatabase(config.databaseUrl)
  await connection.migrate()
  const auth = createAuth({ config, db: connection.db, mailer })
  app = createApp({ config, db: connection.db, auth, mailer, calendarFetcher: fetcher })
})

afterAll(async () => {
  await connection.close()
})

function call(
  path: string,
  { method = 'GET', body, cookie }: { method?: string; body?: unknown; cookie?: string } = {},
) {
  const headers = new Headers({ origin: config.publicOrigin })
  if (body !== undefined) headers.set('content-type', 'application/json')
  if (cookie) headers.set('cookie', cookie)
  return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

const json = async <T>(response: Response): Promise<T> => (await response.json()) as T

async function registerVerifiedUser(email: string): Promise<string> {
  const signUp = await call('/api/auth/sign-up/email', {
    method: 'POST',
    body: { email, password: PASSWORD, name: email.split('@')[0] },
  })
  expect(signUp.status).toBe(200)
  const mail = mailer.sent.filter((sent) => sent.to === email).at(-1)
  const link = new URL(/https?:\/\/\S+/.exec(mail?.text ?? '')?.[0] ?? '')
  await call(`${link.pathname}${link.search}`)
  const signIn = await call('/api/auth/sign-in/email', {
    method: 'POST',
    body: { email, password: PASSWORD },
  })
  return signIn.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0] ?? '')
    .filter((cookie) => cookie.includes('session_token') && !cookie.endsWith('='))
    .join('; ')
}

/** The path of a feed URL, which the app serves under PUBLIC_URL/calendar. */
const feedPath = (url: string) => new URL(url).pathname

describe('calendar feeds', () => {
  const email = 'kalender@example.org'
  let cookie = ''

  beforeAll(async () => {
    cookie = await registerVerifiedUser(email)
  })

  const overview = async () => json<CalendarOverview>(await call('/api/calendar', { cookie }))
  const firstSource = async () => {
    const source = (await overview()).sources[0]
    if (!source) throw new Error('no link')
    return source
  }
  const feedBody = async (url: string) => (await app.request(feedPath(url))).text()
  const count = (body: string) => body.match(/BEGIN:VEVENT/g)?.length ?? 0

  it('needs a signed-in student', async () => {
    expect((await call('/api/calendar')).status).toBe(401)
  })

  it('starts empty and names the hosts it accepts', async () => {
    expect(await overview()).toMatchObject({
      sources: [],
      display: null,
      feeds: [],
      allowedHosts: ['studip.uni-hannover.de'],
      maxSources: 4,
    })
  })

  it('refuses links to other hosts or paths without fetching them', async () => {
    for (const [url, error] of [
      ['https://evil.example/dispatch.php/ical/index/Ab12Cd34', 'host_not_allowed'],
      ['https://studip.uni-hannover.de/index.php', 'invalid_url'],
    ]) {
      const response = await call('/api/calendar/sources', { method: 'POST', cookie, body: { url } })
      expect(response.status).toBe(400)
      expect(await json(response)).toEqual({ error })
    }
    expect(upstream.requested).toEqual([])
  })

  it('stores nothing when the link does not work', async () => {
    upstream.status = 400
    const response = await call('/api/calendar/sources', { method: 'POST', cookie, body: { url: LINK } })
    upstream.status = 200
    expect(response.status).toBe(422)
    expect(await json(response)).toEqual({ error: 'fetch_failed', reason: 'not_found' })
    expect((await overview()).sources).toEqual([])
  })

  it('reads the calendar, colours its subjects and creates a feed of it', async () => {
    const response = await call('/api/calendar/sources', { method: 'POST', cookie, body: { url: LINK } })
    expect(response.status).toBe(201)
    const text = await response.clone().text()
    // The link is a secret: it never comes back, and it is stored encrypted.
    expect(text).not.toContain('Ab12Cd34')
    const [row] = await connection.db.select().from(calendarSource)
    expect(row?.encryptedUrl).not.toContain('Ab12Cd34')

    const result = await json<CalendarOverview>(response)
    const [source] = result.sources
    expect(source).toMatchObject({ host: 'studip.uni-hannover.de', status: 'ok', error: null, label: null })
    expect(source?.events).toHaveLength(21)
    expect(Object.keys(source?.selection.subjects ?? {})).toHaveLength(3)
    expect(result.display).toMatchObject({ showKind: true, changeAlerts: false })
    expect(result.feeds).toEqual([
      expect.objectContaining({
        name: 'Stundenplan',
        sources: [source?.id],
        subjects: null,
        url: expect.stringMatching(/^http:\/\/localhost:5173\/calendar\/[0-9a-f-]{36}\/[\w-]{22}\.ics$/),
      }),
    ])
  })

  it('serves the feed to anyone with its URL, and nothing to a wrong token', async () => {
    const [feed] = (await overview()).feeds
    if (!feed) throw new Error('no feed')
    const response = await app.request(feedPath(feed.url))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8')
    const body = await response.text()
    expect(count(body)).toBe(21)
    expect(body).toContain('SUMMARY:Entfällt: Rechnernetze · Übung')
    expect(body).toContain('X-WR-CALNAME:Stundenplan')

    const etag = response.headers.get('etag') ?? ''
    expect((await app.request(feedPath(feed.url), { headers: { 'if-none-match': etag } })).status).toBe(304)

    const wrong = feedPath(feed.url).replace(/\/[\w-]{22}\.ics$/, '/AAAAAAAAAAAAAAAAAAAAAA.ics')
    expect((await app.request(wrong)).status).toBe(404)
    expect((await app.request('/calendar/not-a-uuid/AAAAAAAAAAAAAAAAAAAAAA.ics')).status).toBe(404)
  })

  it('applies the link’s choices and the display options to its feeds', async () => {
    const source = await firstSource()
    const { feeds, display } = await overview()
    expect(
      (
        await call(`/api/calendar/sources/${source.id}/selection`, {
          method: 'PUT',
          cookie,
          body: { hiddenEvents: 'x' },
        })
      ).status,
    ).toBe(400)
    const saved = await call(`/api/calendar/sources/${source.id}/selection`, {
      method: 'PUT',
      cookie,
      body: {
        ...source.selection,
        excludedSubjects: ['Begrüßung Erstsemester Bachelor Informatik und Technische Informatik'],
        subjects: {
          ...source.selection.subjects,
          Rechnernetze: { ...source.selection.subjects.Rechnernetze, shortName: 'RN' },
        },
      },
    })
    expect(saved.status).toBe(200)
    expect(
      (
        await call('/api/calendar/display', {
          method: 'PUT',
          cookie,
          body: { ...display, cancelled: 'hide' },
        })
      ).status,
    ).toBe(200)
    const body = await feedBody(feeds[0]?.url ?? '')
    expect(count(body)).toBe(21 - 1 - 1)
    expect(body).toContain('SUMMARY:RN · Vorlesung')
    expect(body).not.toContain('Entfällt')
  })

  it('makes feeds per subject, renames them and gives them new links', async () => {
    const source = await firstSource()
    const created = await call('/api/calendar/feeds', {
      method: 'POST',
      cookie,
      body: { name: 'Rechnernetze', sources: [source.id], subjects: ['Rechnernetze'] },
    })
    expect(created.status).toBe(201)
    const feed = await json<CalendarOverview['feeds'][number]>(created)
    const body = await feedBody(feed.url)
    expect(count(body)).toBe(7)
    // One subject of one link: the calendar takes its colour.
    expect(body).toMatch(/X-APPLE-CALENDAR-COLOR:#[0-9a-f]{6}/)

    const renamed = await call(`/api/calendar/feeds/${feed.id}`, {
      method: 'PATCH',
      cookie,
      body: { name: 'RN' },
    })
    expect(await json(renamed)).toMatchObject({ name: 'RN', subjects: ['Rechnernetze'], url: feed.url })

    const fresh = await json<typeof feed>(
      await call(`/api/calendar/feeds/${feed.id}/new-link`, { method: 'POST', cookie }),
    )
    expect(fresh.url).not.toBe(feed.url)
    expect((await app.request(feedPath(feed.url))).status).toBe(404)
    expect((await app.request(feedPath(fresh.url))).status).toBe(200)

    expect((await call(`/api/calendar/feeds/${feed.id}`, { method: 'DELETE', cookie })).status).toBe(204)
    expect((await app.request(feedPath(fresh.url))).status).toBe(404)
  })

  it('lets the student regroup courses and pick any colour', async () => {
    const source = await firstSource()
    const saved = await call(`/api/calendar/sources/${source.id}/selection`, {
      method: 'PUT',
      cookie,
      body: {
        ...source.selection,
        courseSubjects: { 'Übung: Übung Datenbanksysteme': 'Datenbanken' },
        subjects: { ...source.selection.subjects, Rechnernetze: { shortName: 'RN', color: '#1E90FF' } },
      },
    })
    expect(saved.status).toBe(200)
    const selection = await json<CalendarOverview['sources'][number]['selection']>(saved)
    // The new subject gets a colour; the custom one is stored as typed, in lower case.
    expect(selection.subjects.Datenbanken?.color).toBeDefined()
    expect(selection.subjects.Rechnernetze?.color).toBe('#1e90ff')

    const feed = await json<CalendarOverview['feeds'][number]>(
      await call('/api/calendar/feeds', {
        method: 'POST',
        cookie,
        body: { name: 'DB', sources: [source.id], subjects: ['Datenbanken'] },
      }),
    )
    const body = await feedBody(feed.url)
    expect(count(body)).toBe(8)
    expect(body).toContain('SUMMARY:Datenbanken · Übung')
    const all = await feedBody((await overview()).feeds[0]?.url ?? '')
    // Calendar files only take CSS colour names: the custom colour goes out as the nearest one.
    expect(all).toContain('COLOR:dodgerblue')

    await call(`/api/calendar/feeds/${feed.id}`, { method: 'DELETE', cookie })
    await call(`/api/calendar/sources/${source.id}/selection`, {
      method: 'PUT',
      cookie,
      body: source.selection,
    })
  })

  it('keeps other students out of feeds and links', async () => {
    const other = await registerVerifiedUser('andere@example.org')
    const source = await firstSource()
    const [feed] = (await overview()).feeds
    expect(
      (
        await call(`/api/calendar/feeds/${feed?.id}`, {
          method: 'PATCH',
          cookie: other,
          body: { name: 'Meins' },
        })
      ).status,
    ).toBe(404)
    expect((await call(`/api/calendar/feeds/${feed?.id}`, { method: 'DELETE', cookie: other })).status).toBe(
      404,
    )
    expect(
      (await call(`/api/calendar/sources/${source.id}/selection`, { method: 'PUT', cookie: other, body: {} }))
        .status,
    ).toBe(404)
    // Nor can anyone point a feed of their own at someone else's link.
    await call('/api/calendar/sources', { method: 'POST', cookie: other, body: { url: SECOND_LINK } })
    expect(
      (
        await call('/api/calendar/feeds', {
          method: 'POST',
          cookie: other,
          body: { name: 'Fremd', sources: [source.id], subjects: null },
        })
      ).status,
    ).toBe(400)
  })

  it('fetches again by hand at most once a minute', async () => {
    expect((await call('/api/calendar/refresh', { method: 'POST', cookie })).status).toBe(429)
  })

  it('keeps the last good dates when Stud.IP fails or suddenly sends none', async () => {
    const [row] = await connection.db
      .select()
      .from(calendarSource)
      .where(eq(calendarSource.id, (await firstSource()).id))
    const later = (minutes: number) => new Date((row?.lastFetchedAt?.getTime() ?? 0) + minutes * 60_000)
    const sync = (at: Date) => runCalendarSync({ db: connection.db, mailer, config, fetcher }, at)
    upstream.status = 500
    // The other student's link fails too.
    expect(await sync(later(61))).toEqual({ updated: 0, failed: 2 })
    upstream.status = 200
    upstream.body = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'
    // After a failure the next fetch waits twice as long.
    expect(await sync(later(100))).toEqual({ updated: 0, failed: 0 })
    expect((await sync(later(200))).failed).toBeGreaterThanOrEqual(1)
    const source = await firstSource()
    expect(source).toMatchObject({ status: 'error', error: 'empty' })
    expect(source.events).toHaveLength(21)
    upstream.body = SAMPLE
    expect((await sync(later(400))).updated).toBeGreaterThanOrEqual(1)
    expect((await firstSource()).status).toBe('ok')
  })

  it('mails changes when alerts are on, and stops after the unsubscribe link', async () => {
    const { display } = await overview()
    await call('/api/calendar/display', { method: 'PUT', cookie, body: { ...display, changeAlerts: true } })
    // The last Rechnernetze lecture (3 November) is cancelled.
    upstream.body = SAMPLE.replace(
      /SUMMARY:Vorlesung: Rechnernetze(\r\n(?:(?!END:VEVENT).)*\r\n)*?DTSTART;TZID=Europe\/Berlin:20261103/s,
      (match) =>
        match.replace('SUMMARY:Vorlesung: Rechnernetze', 'SUMMARY:Vorlesung: Rechnernetze (fällt aus)'),
    )
    expect(upstream.body).not.toBe(SAMPLE)
    const source = await firstSource()
    const now = new Date('2026-10-20T08:00:00Z')
    await connection.db
      .update(calendarSource)
      .set({ lastFetchedAt: new Date(now.getTime() - 2 * 3_600_000) })
      .where(eq(calendarSource.id, source.id))
    const sentBefore = mailer.sent.length
    expect(
      (await runCalendarSync({ db: connection.db, mailer, config, fetcher }, now)).updated,
    ).toBeGreaterThanOrEqual(1)

    const alerts = mailer.sent.slice(sentBefore).filter((mail) => mail.to === email)
    expect(alerts).toHaveLength(1)
    const [alert] = alerts
    expect(alert?.subject).toBe('Stundenplan: 1 Änderung')
    expect(alert?.text).toContain('Entfällt: RN · Vorlesung')
    expect(alert?.text).not.toContain('Ab12Cd34')
    expect(alert?.headers?.['List-Unsubscribe']).toContain('list=calendar')

    const { changes } = await overview()
    expect(changes[0]).toMatchObject({
      kind: 'cancelled',
      course: 'Vorlesung: Rechnernetze',
      sourceId: source.id,
    })

    const oneClick = new URL(/<(.+)>/.exec(alert?.headers?.['List-Unsubscribe'] ?? '')?.[1] ?? '')
    const reminderToken = oneClick.searchParams.get('token') ?? ''
    // A token for change alerts does not turn off exam reminders, nor the other way round.
    expect(
      (
        await app.request(`/api/notifications/unsubscribe?token=${encodeURIComponent(reminderToken)}`, {
          method: 'POST',
        })
      ).status,
    ).toBe(400)
    expect((await app.request(`${oneClick.pathname}${oneClick.search}`, { method: 'POST' })).status).toBe(200)
    expect((await overview()).display?.changeAlerts).toBe(false)
  })

  it('gives another link its own feed and its own choices, and mixes links on request', async () => {
    const duplicate = await call('/api/calendar/sources', { method: 'POST', cookie, body: { url: LINK } })
    expect(duplicate.status).toBe(409)
    expect(await json(duplicate)).toEqual({ error: 'duplicate' })

    const added = await call('/api/calendar/sources', {
      method: 'POST',
      cookie,
      body: { url: SECOND_LINK, label: 'Zweitfach' },
    })
    expect(added.status).toBe(201)
    const result = await json<CalendarOverview>(added)
    const [first, second] = result.sources
    expect(second).toMatchObject({ label: 'Zweitfach' })
    expect(second?.events).toHaveLength(2)
    // Its own colours and choices: nothing of the first link's selection carries over.
    expect(second?.selection.subjects.Compilerbau?.color).toBeDefined()
    expect(second?.selection.excludedSubjects).toEqual([])
    const own = result.feeds.find((feed) => feed.sources.length === 1 && feed.sources[0] === second?.id)
    expect(own?.name).toBe('Zweitfach')
    const ownBody = await feedBody(own?.url ?? '')
    expect(count(ownBody)).toBe(2)
    // The first link's feed stays as it was.
    const firstFeed = result.feeds.find((feed) => feed.sources[0] === first?.id)
    // 21 dates, less the welcome left out and the two cancelled ones hidden.
    expect(count(await feedBody(firstFeed?.url ?? ''))).toBe(18)

    const mixed = await json<CalendarOverview['feeds'][number]>(
      await call('/api/calendar/feeds', {
        method: 'POST',
        cookie,
        body: { name: 'Alles', sources: [first?.id, second?.id], subjects: null },
      }),
    )
    const mixedBody = await feedBody(mixed.url)
    // The first link's 18 and both dates of the second: the welcome date the first link leaves out is one the
    // second link keeps.
    expect(count(mixedBody)).toBe(20)
    expect(mixedBody).toContain('SUMMARY:Compilerbau · Vorlesung')
    expect(mixedBody).toContain('SUMMARY:RN · Vorlesung')
  })

  it('allows at most four links', async () => {
    for (const key of ['Aa11Bb22', 'Cc33Dd44']) {
      const response = await call('/api/calendar/sources', {
        method: 'POST',
        cookie,
        body: { url: `https://studip.uni-hannover.de/dispatch.php/ical/index/${key}` },
      })
      expect(response.status).toBe(201)
    }
    const fifth = await call('/api/calendar/sources', {
      method: 'POST',
      cookie,
      body: { url: 'https://studip.uni-hannover.de/dispatch.php/ical/index/Ee55Ff66' },
    })
    expect(fifth.status).toBe(409)
    expect(await json(fifth)).toEqual({ error: 'source_limit', limit: 4 })
    const { sources } = await overview()
    for (const source of sources.slice(2)) {
      expect((await call(`/api/calendar/sources/${source.id}`, { method: 'DELETE', cookie })).status).toBe(
        200,
      )
    }
  })

  it('replaces and renames a link', async () => {
    const second = (await overview()).sources[1]
    if (!second) throw new Error('no second link')
    // The first link is not available for the second one.
    const taken = await call(`/api/calendar/sources/${second.id}`, {
      method: 'PUT',
      cookie,
      body: { url: LINK },
    })
    expect(taken.status).toBe(409)
    const renamed = await call(`/api/calendar/sources/${second.id}`, {
      method: 'PUT',
      cookie,
      body: { url: SECOND_LINK, label: 'Nebenfach' },
    })
    expect((await json<CalendarOverview>(renamed)).sources[1]?.label).toBe('Nebenfach')
  })

  it('includes every link in the account data export', async () => {
    const exported = await json<{
      calendar: { links: { link: string; events: unknown[] }[]; feeds: { links: string[] }[] }
    }>(await call('/api/account/export', { cookie }))
    expect(exported.calendar.links.map((link) => [link.link, link.events.length])).toEqual([
      [LINK, 21],
      [SECOND_LINK, 2],
    ])
    expect(exported.calendar.feeds.map((feed) => feed.links.length)).toEqual([1, 1, 2])
  })

  it('removes a link with its dates and own feeds, and with the last one everything', async () => {
    const { sources, feeds } = await overview()
    const [first, second] = sources
    const firstOnly = feeds.find((feed) => feed.sources.length === 1 && feed.sources[0] === first?.id)
    const mixed = feeds.find((feed) => feed.sources.length === 2)
    const afterFirst = await json<CalendarOverview>(
      await call(`/api/calendar/sources/${first?.id}`, { method: 'DELETE', cookie }),
    )
    expect(afterFirst.feeds.map((feed) => feed.sources)).toEqual([[second?.id], [second?.id]])
    expect((await app.request(feedPath(firstOnly?.url ?? ''))).status).toBe(404)
    expect(count(await feedBody(mixed?.url ?? ''))).toBe(2)

    const afterLast = await json<CalendarOverview>(
      await call(`/api/calendar/sources/${second?.id}`, { method: 'DELETE', cookie }),
    )
    expect(afterLast).toMatchObject({ sources: [], display: null, feeds: [] })
    expect((await app.request(feedPath(mixed?.url ?? ''))).status).toBe(404)
  })
})

describe('feed paths', () => {
  it('leave the calendar page and every other /calendar path to the web app', async () => {
    const auth = createAuth({ config, db: connection.db, mailer })
    const withWeb = createApp({
      config,
      db: connection.db,
      auth,
      mailer,
      calendarFetcher: fetcher,
      staticFiles: { assets: (_c, next) => next(), index: async (c) => c.text('web app') },
    })
    expect(await (await withWeb.request('/calendar')).text()).toBe('web app')
    expect(await (await withWeb.request('/calendar/settings/x')).text()).toBe('web app')
    const feed = await withWeb.request(
      '/calendar/00000000-0000-4000-8000-000000000000/AAAAAAAAAAAAAAAAAAAAAA.ics',
    )
    expect(feed.status).toBe(404)
    expect(await feed.text()).toBe('Not found')
  })
})

describe('link checks and feed caching', () => {
  it('limits link checks per student and changes the ETag when a link changes', async () => {
    const cookie = await registerVerifiedUser('limit@example.org')
    const added = await call('/api/calendar/sources', { method: 'POST', cookie, body: { url: LINK } })
    expect(added.status).toBe(201)
    const { sources, feeds } = await json<CalendarOverview>(added)
    const path = feedPath(feeds[0]?.url ?? '')
    const etag = (await app.request(path)).headers.get('etag') ?? ''
    expect((await app.request(path, { headers: { 'if-none-match': etag } })).status).toBe(304)

    const replace = () =>
      call(`/api/calendar/sources/${sources[0]?.id}`, { method: 'PUT', cookie, body: { url: LINK } })
    await new Promise((resolve) => setTimeout(resolve, 5))
    // Fetching the same dates again changes nothing for subscribers.
    expect((await replace()).status).toBe(200)
    expect((await app.request(path, { headers: { 'if-none-match': etag } })).status).toBe(304)
    upstream.body = SAMPLE.replace('Audimax', 'Kleiner Hörsaal')
    expect((await replace()).status).toBe(200)
    upstream.body = SAMPLE
    const changed = await app.request(path, { headers: { 'if-none-match': etag } })
    expect(changed.status).toBe(200)
    expect(changed.headers.get('etag')).not.toBe(etag)

    // Ten checks per ten minutes, the POST included.
    for (let check = 4; check <= 10; check++) expect((await replace()).status).toBe(200)
    const requested = upstream.requested.length
    const limited = await replace()
    expect(limited.status).toBe(429)
    expect(await limited.json()).toEqual({ error: 'too_many_requests' })
    expect(upstream.requested.length).toBe(requested)
  })
})

describe('calendar sync', () => {
  it('fetches due links even when more failing links than a batch are waiting out their backoff', async () => {
    await registerVerifiedUser('backoff@example.org')
    const [owner] = await connection.db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, 'backoff@example.org'))
    const userId = owner?.id ?? ''
    await connection.db.insert(calendar).values({ userId, settings: {} as never })
    const now = new Date()
    // Fetched two intervals ago: due without failures, still waiting with them.
    const fetchedAt = new Date(now.getTime() - 2 * config.calendar.refreshMinutes * 60_000 - 1000)
    const row = (url: string, failures: number) => ({
      userId,
      encryptedUrl: encryptSourceUrl(config.authSecret, url),
      host: 'studip.uni-hannover.de',
      status: 'error' as const,
      failures,
      lastFetchedAt: fetchedAt,
      selection: { subjects: {}, hidden: [] } as never,
    })
    const failing = Array.from({ length: 30 }, (_, i) => `${LINK}fail${i}`)
    // Older than the healthy one, so they would come first.
    await connection.db
      .insert(calendarSource)
      .values(failing.map((url) => ({ ...row(url, 3), lastFetchedAt: new Date(fetchedAt.getTime() - 1000) })))
    const healthy = `${LINK}healthy`
    await connection.db.insert(calendarSource).values(row(healthy, 0))
    upstream.requested = []
    const run = await runCalendarSync({ db: connection.db, mailer, config, fetcher }, now)
    expect(upstream.requested).toEqual([healthy])
    expect(run).toEqual({ updated: 1, failed: 0 })
  })
})

describe('changes that happen at the same time', () => {
  type Source = CalendarOverview['sources'][number]

  /** A student with one link, and shortcuts for what the calendar page sends. */
  async function student(name: string) {
    const cookie = await registerVerifiedUser(`${name}@example.org`)
    const request = (path: string, method: string, body?: unknown) =>
      call(`/api/calendar${path}`, { method, cookie, body })
    const overview = async () => json<CalendarOverview>(await request('', 'GET'))
    const added = await json<CalendarOverview>(await request('/sources', 'POST', { url: LINK }))
    const [source] = added.sources
    if (!source || !added.display) throw new Error('no link')
    return { request, overview, source, display: added.display }
  }

  /** Lets the link be fetched by hand again. */
  const makeDue = (id: string) =>
    connection.db.update(calendarSource).set({ lastFetchedAt: null }).where(eq(calendarSource.id, id))

  /** Holds the next answer back until all these links were asked for, so the requests overlap. */
  const overlap = (count: number) => {
    upstream.requested = []
    upstream.during = () => vi.waitFor(() => expect(upstream.requested).toHaveLength(count))
  }

  it.each([200, 500])(
    'drops a refresh of an address the student replaced meanwhile (answer %i)',
    async (status) => {
      const { request, overview, source } = await student(`ersetzt-${status}`)
      await makeDue(source.id)
      upstream.during = async () => {
        await request(`/sources/${source.id}`, 'PUT', { url: SECOND_LINK })
        upstream.status = status
      }
      expect((await request('/refresh', 'POST')).status).toBe(200)
      upstream.status = 200
      const [after] = (await overview()).sources
      expect(after).toMatchObject({ status: 'ok', error: null })
      expect(after?.events).toHaveLength(2)
    },
  )

  it('keeps choices saved while a new address is being checked', async () => {
    const { request, overview, source } = await student('auswahl')
    upstream.during = async () =>
      request(`/sources/${source.id}/selection`, 'PUT', {
        ...source.selection,
        excludedSubjects: ['Rechnernetze'],
      })
    expect((await request(`/sources/${source.id}`, 'PUT', { url: SECOND_LINK })).status).toBe(200)
    expect((await overview()).sources[0]?.selection.excludedSubjects).toEqual(['Rechnernetze'])
  })

  it('lets calendars of single subjects follow courses that move to another subject', async () => {
    const { request, overview, source } = await student('umziehen')
    const added = await json<CalendarOverview>(await request('/sources', 'POST', { url: SECOND_LINK }))
    const second = added.sources[1]
    if (!second) throw new Error('no second link')
    const add = (name: string, sources: string[], subjects: string[] | null) =>
      request('/feeds', 'POST', { name, sources, subjects })
    await add('Netze', [source.id], ['Rechnernetze'])
    await add('Mix', [source.id, second.id], ['Rechnernetze', 'Compilerbau'])
    await add('Andere', [second.id], ['Rechnernetze'])
    const subjectsOf = async () => {
      const { feeds } = await overview()
      return Object.fromEntries(feeds.map((feed) => [feed.name, feed.subjects]))
    }

    const courses = [
      ...new Set(source.events.flatMap((e) => (e.subject === 'Rechnernetze' ? [e.course] : []))),
    ]
    expect(courses.length).toBeGreaterThan(1)
    const group = (moved: string[], subject: string) =>
      request(`/sources/${source.id}/selection`, 'PUT', {
        ...source.selection,
        courseSubjects: Object.fromEntries(moved.map((course) => [course, subject])),
      })

    // One of its courses stays, so the subject does too.
    expect((await group(courses.slice(1), 'Netze')).status).toBe(200)
    expect((await subjectsOf()).Netze).toEqual(['Rechnernetze'])

    expect((await group(courses, 'Netze')).status).toBe(200)
    const after = await subjectsOf()
    expect(after.Netze).toEqual(['Netze'])
    expect(after.Mix).toEqual(['Netze', 'Compilerbau'])
    expect(after.Andere).toEqual(['Rechnernetze'])
    expect(after.Stundenplan).toBeNull()

    await group([], '')
    expect((await subjectsOf()).Netze).toEqual(['Rechnernetze'])
  })

  it('applies only what a page changed when it says what it started from', async () => {
    const { request, overview, source, display } = await student('zwei-fenster')
    const base = source.selection
    const save = (change: Partial<Source['selection']>) =>
      request(`/sources/${source.id}/selection`, 'PUT', { ...base, ...change, base })
    expect((await save({ excludedCourses: ['Vorlesung: Rechnernetze'] })).status).toBe(200)
    const renamed = { ...base.subjects, Rechnernetze: { ...base.subjects.Rechnernetze, shortName: 'RN' } }
    expect((await save({ subjects: renamed })).status).toBe(200)
    const [after] = (await overview()).sources
    expect(after?.selection.excludedCourses).toEqual(['Vorlesung: Rechnernetze'])
    expect(after?.selection.subjects.Rechnernetze?.shortName).toBe('RN')

    // The alerts were turned off from an e-mail while the page was open.
    const open = { ...display, changeAlerts: true }
    await request('/display', 'PUT', display)
    const saved = await request('/display', 'PUT', { ...open, showKind: false, base: open })
    expect(await json(saved)).toEqual({ ...display, showKind: false, changeAlerts: false })
  })

  it('adds a link once when it is sent twice, and never more than four', async () => {
    const { request, overview } = await student('doppelt')
    const add = (url: string) => request('/sources', 'POST', { url })
    const statuses = async (urls: string[]) => {
      overlap(urls.length)
      return (await Promise.all(urls.map(add))).map((response) => response.status).sort()
    }
    expect(await statuses([SECOND_LINK, SECOND_LINK])).toEqual([201, 409])
    const more = ['Aa11Bb22', 'Cc33Dd44', 'Ee55Ff66'].map((key) => LINK.replace('Ab12Cd34', key))
    expect(await statuses(more)).toEqual([201, 201, 409])
    const { sources, feeds } = await overview()
    expect(sources).toHaveLength(4)
    // Every stored link came with its feed.
    expect(feeds.map((feed) => feed.sources)).toEqual(
      expect.arrayContaining(sources.map((source) => [source.id])),
    )
  })

  it('stores a link only together with its feed, so the student can try again', async () => {
    const { request, overview } = await student('halb')
    await connection.db.execute(
      sql`ALTER TABLE calendar_feed ADD CONSTRAINT no_second CHECK (name <> 'Zweitfach')`,
    )
    const add = () => request('/sources', 'POST', { url: SECOND_LINK, label: 'Zweitfach' })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await add()).status).toBe(500)
    logged.mockRestore()
    await connection.db.execute(sql`ALTER TABLE calendar_feed DROP CONSTRAINT no_second`)
    expect((await overview()).sources).toHaveLength(1)
    expect((await add()).status).toBe(201)
  })

  it('keeps the feed limit and gives every new link another address', async () => {
    const { request, overview, source } = await student('viele-feeds')
    const [account] = await connection.db
      .select({ userId: calendarSource.userId })
      .from(calendarSource)
      .where(eq(calendarSource.id, source.id))
    await connection.db.insert(calendarFeed).values(
      Array.from({ length: 28 }, (_, index) => ({
        userId: account?.userId ?? '',
        name: `Feed ${index}`,
        sourceIds: [source.id],
      })),
    )
    const add = () => request('/feeds', 'POST', { name: 'Neu', sources: [source.id], subjects: null })
    expect((await Promise.all([add(), add()])).map((response) => response.status).sort()).toEqual([201, 409])

    const [feed] = (await overview()).feeds
    const renew = async () => json<{ url: string }>(await request(`/feeds/${feed?.id}/new-link`, 'POST'))
    const urls = (await Promise.all([renew(), renew()])).map(({ url }) => url)
    expect(new Set([feed?.url, ...urls]).size).toBe(3)
  })

  it('removes a link’s entries from the change list and keeps those of other links', async () => {
    const { request, source } = await student('aenderungen')
    const { sources } = await json<CalendarOverview>(await request('/sources', 'POST', { url: SECOND_LINK }))
    const second = sources[1]
    const [event] = source.events
    if (!second || !event) throw new Error('no second link')
    const change = (sourceId: string) => ({
      ...event,
      kind: 'removed' as const,
      detectedAt: event.start,
      sourceId,
    })
    const [account] = await connection.db
      .select({ userId: calendarSource.userId })
      .from(calendarSource)
      .where(eq(calendarSource.id, source.id))
    await connection.db
      .update(calendar)
      .set({ changes: [change(source.id), change(second.id)] })
      .where(eq(calendar.userId, account?.userId ?? ''))
    const left = await json<CalendarOverview>(await request(`/sources/${source.id}`, 'DELETE'))
    expect(left.changes.map((entry) => entry.sourceId)).toEqual([second.id])
    expect((await request(`/sources/${source.id}`, 'DELETE')).status).toBe(404)
  })

  it('fetches all links at once by hand', async () => {
    const { request } = await student('gleichzeitig')
    const { sources } = await json<CalendarOverview>(await request('/sources', 'POST', { url: SECOND_LINK }))
    for (const { id } of sources) await makeDue(id)
    overlap(2)
    const after = await json<CalendarOverview>(await request('/refresh', 'POST'))
    expect(after.sources.map(({ status }) => status)).toEqual(['ok', 'ok'])
  })

  it('shows whole days as dates in feeds', async () => {
    const { request, overview, source } = await student('ganztags')
    upstream.body = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:frei@example.org',
      'SUMMARY:Vorlesungsfrei',
      'DTSTART;VALUE=DATE:20261025',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    await request(`/sources/${source.id}`, 'PUT', { url: LINK })
    upstream.body = SAMPLE
    const body = await (await app.request(feedPath((await overview()).feeds[0]?.url ?? ''))).text()
    expect(body).toContain('DTSTART;VALUE=DATE:20261025\r\nDTEND;VALUE=DATE:20261026\r\n')
  })

  it('believes an empty calendar only after three empty answers in a row', async () => {
    const { request, overview, source } = await student('leer')
    const sync = async (body: string, status = 200) => {
      await makeDue(source.id)
      Object.assign(upstream, { body, status })
      await request('/refresh', 'POST')
      Object.assign(upstream, { body: SAMPLE, status: 200 })
      const [after] = (await overview()).sources
      return [after?.error, after?.events.length]
    }
    const empty = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'
    // Failures before or in between say nothing about the dates.
    expect(await sync('', 500)).toEqual(['unreachable', 21])
    expect(await sync('', 500)).toEqual(['unreachable', 21])
    expect(await sync(empty)).toEqual(['empty', 21])
    expect(await sync(empty)).toEqual(['empty', 21])
    expect(await sync('', 500)).toEqual(['unreachable', 21])
    expect(await sync(empty)).toEqual(['empty', 21])
    expect(await sync(empty)).toEqual(['empty', 21])
    expect(await sync(empty)).toEqual([null, 0])
  })

  it('syncs the other links when one breaks, without logging its dates', async () => {
    const broken = await student('kaputt')
    const healthy = await student('heil')
    await connection.db.update(calendarSource).set({ lastFetchedAt: new Date() })
    await connection.db
      .update(calendarSource)
      .set({ events: { geheim: 'Geheime Vorlesung' } as never })
      .where(eq(calendarSource.id, broken.source.id))
    await makeDue(broken.source.id)
    await makeDue(healthy.source.id)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const run = await runCalendarSync({ db: connection.db, mailer, config, fetcher })
    const messages = logged.mock.calls.flat().map(String)
    logged.mockRestore()
    expect(run).toEqual({ updated: 1, failed: 1 })
    expect(messages).toEqual([expect.stringMatching(/^\[calendar\] refresh failed: \w+$/)])
  })
})
