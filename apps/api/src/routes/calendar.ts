import { createHash } from 'node:crypto'
import {
  type CalendarDisplay,
  type CalendarEvent,
  type CalendarFeedView,
  type CalendarOverview,
  type CalendarSelection,
  calendarColor,
  calendarDisplaySchema,
  calendarSelectionSchema,
  calendarSubjects,
  eventTitle,
  groupedEvents,
  linkSettings,
  MAX_CALENDAR_SOURCES,
  mixedFeedEvents,
  withSubjectColors,
} from '@study-plan/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import { renderCalendar } from '../calendar/ics.ts'
import { applyChange } from '../calendar/merge.ts'
import { decryptSourceUrl, encryptSourceUrl, feedToken, isFeedToken } from '../calendar/secrets.ts'
import { fetchSourceCalendar, parseSourceUrl } from '../calendar/source.ts'
import {
  type CalendarDependencies,
  claimSource,
  keepSubjects,
  MANUAL_REFRESH_MS,
  readDisplay,
  readSelection,
  refreshSource,
} from '../calendar/sync.ts'
import type { Config } from '../config.ts'
import type { Database } from '../db/connection.ts'
import { calendar, calendarFeed, calendarSource, user } from '../db/schema.ts'
import { createRateLimiter } from '../rate-limit.ts'
import { verifyUnsubscribeToken } from '../reminders.ts'
import type { AppEnv } from '../types.ts'

const MAX_FEEDS = 30

const readJson = (request: Request): Promise<unknown> => request.json().catch(() => null)

const feedName = z.string().trim().min(1).max(80)
const feedSubjects = z.array(z.string().min(1).max(500)).max(500).nullable()
const feedSources = z.array(z.uuid()).min(1).max(MAX_CALENDAR_SOURCES)
const sourceBody = z.object({
  url: z.string().min(1).max(2000),
  label: z.string().trim().max(40).optional(),
})
const createFeedBody = z.object({ name: feedName, sources: feedSources, subjects: feedSubjects })
const updateFeedBody = z.object({
  name: feedName.optional(),
  sources: feedSources.optional(),
  subjects: feedSubjects.optional(),
})

/** `base` is what the page started from; with it only the student's own change is applied to the stored settings. */
const selectionBody = calendarSelectionSchema.extend({ base: calendarSelectionSchema.optional() })
const displayBody = calendarDisplaySchema.extend({ base: calendarDisplaySchema.optional() })

const DEFAULT_FEED_NAMES = { de: 'Stundenplan', en: 'Timetable' }
const FEED_LABELS = {
  de: { cancelled: 'Entfällt', description: 'Aus Stud.IP, ausgewählt auf study-plan.de' },
  en: { cancelled: 'Cancelled', description: 'From Stud.IP, selected on study-plan.de' },
}

type FeedRow = typeof calendarFeed.$inferSelect
type SourceRow = typeof calendarSource.$inferSelect

/** Raise when the rendered file changes for the same data, so cached feeds are sent again. */
const FEED_FORMAT = 2

/** Feeds live under the calendar page's path: /calendar/<feed id>/<token>.ics. */
export const CALENDAR_FEED_PATH = '/calendar'

export const feedUrl = (config: Config, feed: Pick<FeedRow, 'id' | 'tokenVersion'>): string =>
  `${config.publicUrl}${CALENDAR_FEED_PATH}/${feed.id}/${feedToken(config.authSecret, feed.id, feed.tokenVersion)}.ics`

const feedView = (config: Config, feed: FeedRow): CalendarFeedView => ({
  id: feed.id,
  name: feed.name,
  sources: feed.sourceIds,
  subjects: feed.subjects,
  url: feedUrl(config, feed),
  createdAt: feed.createdAt.toISOString(),
})

/** A student's links, oldest first. */
const sourcesOf = (db: Database, userId: string) =>
  db
    .select()
    .from(calendarSource)
    .where(eq(calendarSource.userId, userId))
    .orderBy(asc(calendarSource.createdAt), asc(calendarSource.id))

/** The ids and links of a student, without the dates. */
const linksOf = (db: Database, userId: string) =>
  db
    .select({ id: calendarSource.id, encryptedUrl: calendarSource.encryptedUrl })
    .from(calendarSource)
    .where(eq(calendarSource.userId, userId))

/**
 * Locks the student's calendar until the transaction ends, before any of its links. Requests that change links or
 * feeds take turns this way, so what one has checked still holds when it writes. False when there is no calendar.
 */
const lockCalendar = async (tx: Database, userId: string): Promise<boolean> => {
  const rows = await tx
    .select({ userId: calendar.userId })
    .from(calendar)
    .where(eq(calendar.userId, userId))
    .for('update')
  return rows.length > 0
}

const feedsOf = (db: Database, userId: string) =>
  db
    .select()
    .from(calendarFeed)
    .where(eq(calendarFeed.userId, userId))
    .orderBy(asc(calendarFeed.createdAt), asc(calendarFeed.id))

/** The dates a feed shows, each with the settings of the link it comes from. */
function feedDates(
  feed: Pick<FeedRow, 'sourceIds' | 'subjects'>,
  sources: readonly SourceRow[],
  display: CalendarDisplay,
) {
  const links = feed.sourceIds.flatMap((id) => {
    const source = sources.find((candidate) => candidate.id === id)
    return source
      ? [{ events: source.events, settings: linkSettings(display, readSelection(source.selection)) }]
      : []
  })
  return mixedFeedEvents(links, feed.subjects)
}

/** For every subject that a new grouping of a link's courses leaves without any: the subjects its courses are in now. */
function movedSubjects(
  events: readonly CalendarEvent[],
  before: CalendarSelection,
  after: CalendarSelection,
): Map<string, Set<string>> {
  const now = groupedEvents(events, after)
  const left = new Set(now.map((event) => event.subject))
  const moved = new Map<string, Set<string>>()
  groupedEvents(events, before).forEach(({ subject }, index) => {
    const target = now[index]?.subject
    if (target === undefined || left.has(subject)) return
    moved.set(subject, (moved.get(subject) ?? new Set()).add(target))
  })
  return moved
}

/** Feeds of single subjects name them: they follow a link's courses into other subjects instead of running empty. */
async function moveFeedSubjects(
  tx: Database,
  userId: string,
  sourceId: string,
  moved: ReadonlyMap<string, ReadonlySet<string>>,
) {
  if (moved.size === 0) return
  const feeds = (await feedsOf(tx, userId)).filter(
    (feed) => feed.sourceIds.includes(sourceId) && feed.subjects?.some((subject) => moved.has(subject)),
  )
  if (feeds.length === 0) return
  const others = (await sourcesOf(tx, userId)).filter((source) => source.id !== sourceId)
  for (const feed of feeds) {
    // Another link of a mixed feed may have a subject of the same name, which stays.
    const elsewhere = new Set(
      others
        .filter((source) => feed.sourceIds.includes(source.id))
        .flatMap((source) => calendarSubjects(groupedEvents(source.events, readSelection(source.selection)))),
    )
    const subjects = (feed.subjects ?? []).flatMap((subject) => {
      const targets = moved.get(subject)
      return targets ? [...(elsewhere.has(subject) ? [subject] : []), ...targets] : [subject]
    })
    await tx
      .update(calendarFeed)
      .set({ subjects: [...new Set(subjects)] })
      .where(eq(calendarFeed.id, feed.id))
  }
}

async function overview(db: Database, config: Config, userId: string): Promise<CalendarOverview> {
  const [account] = await db.select().from(calendar).where(eq(calendar.userId, userId))
  const sources = account ? await sourcesOf(db, userId) : []
  const feeds = account ? await feedsOf(db, userId) : []
  return {
    sources: sources.map((source) => ({
      id: source.id,
      host: source.host,
      label: source.label,
      status: source.status,
      error: source.lastError,
      lastFetchedAt: source.lastFetchedAt?.toISOString() ?? null,
      lastSuccessAt: source.lastSuccessAt?.toISOString() ?? null,
      createdAt: source.createdAt.toISOString(),
      events: source.events,
      selection: readSelection(source.selection),
    })),
    display: account ? readDisplay(account.settings) : null,
    changes: account?.changes ?? [],
    feeds: feeds.map((feed) => feedView(config, feed)),
    allowedHosts: config.calendar.sourceHosts,
    refreshMinutes: config.calendar.refreshMinutes,
    maxSources: MAX_CALENDAR_SOURCES,
  }
}

/** The signed-in student's calendar links, settings and feeds. Mounted under /api/calendar. */
export function calendarRoutes(dependencies: CalendarDependencies) {
  const { db, config } = dependencies
  const routes = new Hono<AppEnv>()
  // Every link check fetches Stud.IP, so a student cannot make the server hammer it.
  const linkChecks = createRateLimiter({ limit: 10, windowMs: 10 * 60_000 })

  /** Matches one of the student's links; nothing for an id that is none. */
  const isOwnSource = (userId: string, sourceId: string) =>
    z.uuid().safeParse(sourceId).success
      ? and(eq(calendarSource.id, sourceId), eq(calendarSource.userId, userId))
      : sql`false`

  const ownFeed = async (userId: string, feedId: string) => {
    if (!z.uuid().safeParse(feedId).success) return null
    const [row] = await db
      .select()
      .from(calendarFeed)
      .where(and(eq(calendarFeed.id, feedId), eq(calendarFeed.userId, userId)))
    return row ?? null
  }

  /** Whether every id names one of the student's links. */
  const ownSources = async (tx: Database, userId: string, ids: readonly string[]) => {
    const own = new Set((await linksOf(tx, userId)).map((source) => source.id))
    return ids.every((id) => own.has(id))
  }

  /** Whether the student already has this address, apart from the link `except`. */
  const isDuplicate = async (tx: Database, userId: string, url: string, except?: string) =>
    (await linksOf(tx, userId)).some(
      (source) => source.id !== except && decryptSourceUrl(config.authSecret, source.encryptedUrl) === url,
    )

  type LinkCheck =
    | { ok: true; url: string; host: string; events: CalendarEvent[] }
    | { ok: false; response: Response }

  /**
   * Checks a pasted link and fetches it, so a wrong one is reported at once and never stored. `except` is the link
   * being replaced, which may stay the same.
   */
  const checkLink = async (
    c: Context<AppEnv>,
    userId: string,
    input: string,
    except?: string,
  ): Promise<LinkCheck> => {
    const parsed = parseSourceUrl(input, config.calendar.sourceHosts)
    if (!parsed.ok) return { ok: false, response: c.json({ error: parsed.error }, 400) }
    if (await isDuplicate(db, userId, parsed.url, except)) {
      return { ok: false, response: c.json({ error: 'duplicate' }, 409) }
    }
    if (!linkChecks.allow(userId)) {
      return { ok: false, response: c.json({ error: 'too_many_requests' }, 429) }
    }
    const fetched = await fetchSourceCalendar(parsed.url, dependencies.fetcher)
    if (!fetched.ok) {
      return { ok: false, response: c.json({ error: 'fetch_failed', reason: fetched.error }, 422) }
    }
    return { ok: true, url: parsed.url, host: parsed.host, events: fetched.events }
  }

  routes.get('/', async (c) => c.json(await overview(db, config, c.get('user').id)))

  /** Adds a link with a feed of its own. The first one also creates the account's display settings. */
  routes.post('/sources', async (c) => {
    const body = sourceBody.safeParse(await readJson(c.req.raw))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const userId = c.get('user').id
    const limitReached = () => c.json({ error: 'source_limit', limit: MAX_CALENDAR_SOURCES }, 409)
    if ((await linksOf(db, userId)).length >= MAX_CALENDAR_SOURCES) return limitReached()
    const link = await checkLink(c, userId, body.data.url)
    if (!link.ok) return link.response

    const now = new Date()
    const label = body.data.label || null
    const problem = await db.transaction(async (tx) => {
      // Creates the calendar or locks it like lockCalendar; both checks above are repeated under the lock.
      await tx
        .insert(calendar)
        .values({ userId, settings: calendarDisplaySchema.parse({}) })
        .onConflictDoUpdate({ target: calendar.userId, set: { updatedAt: now } })
      const count = (await linksOf(tx, userId)).length
      if (count >= MAX_CALENDAR_SOURCES) return 'source_limit'
      if (await isDuplicate(tx, userId, link.url)) return 'duplicate'
      const [created] = await tx
        .insert(calendarSource)
        .values({
          userId,
          encryptedUrl: encryptSourceUrl(config.authSecret, link.url),
          host: link.host,
          label,
          status: 'ok',
          lastFetchedAt: now,
          lastSuccessAt: now,
          events: link.events,
          selection: withSubjectColors(calendarSelectionSchema.parse({}), calendarSubjects(link.events)),
        })
        .returning({ id: calendarSource.id })
      if (!created) throw new Error('source insert returned nothing')
      // Each link gets a calendar of its own; calendars that mix links are the student's to make.
      if ((await tx.$count(calendarFeed, eq(calendarFeed.userId, userId))) < MAX_FEEDS) {
        const [owner] = await tx.select({ locale: user.locale }).from(user).where(eq(user.id, userId))
        const base = DEFAULT_FEED_NAMES[owner?.locale === 'en' ? 'en' : 'de']
        await tx.insert(calendarFeed).values({
          userId,
          name: label ?? (count === 0 ? base : `${base} ${count + 1}`),
          sourceIds: [created.id],
          subjects: null,
        })
      }
      return null
    })
    if (problem === 'source_limit') return limitReached()
    if (problem) return c.json({ error: problem }, 409)
    return c.json(await overview(db, config, userId), 201)
  })

  /** Replaces a link and its name. Its choices and feeds stay. */
  routes.put('/sources/:id', async (c) => {
    const body = sourceBody.safeParse(await readJson(c.req.raw))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const userId = c.get('user').id
    const id = c.req.param('id')
    if (!(await db.$count(calendarSource, isOwnSource(userId, id))))
      return c.json({ error: 'not_found' }, 404)
    const link = await checkLink(c, userId, body.data.url, id)
    if (!link.ok) return link.response
    const now = new Date()
    const outcome = await db.transaction(async (tx) => {
      await lockCalendar(tx, userId)
      // Read again: the fetch took a while, and the student may have changed their choices or removed the link.
      const [source] = await tx
        .select({ selection: calendarSource.selection, events: calendarSource.events })
        .from(calendarSource)
        .where(isOwnSource(userId, id))
        .for('update')
      if (!source) return 'not_found'
      if (await isDuplicate(tx, userId, link.url, id)) return 'duplicate'
      const chosen = readSelection(source.selection)
      const events = keepSubjects(source.events, link.events)
      await tx
        .update(calendarSource)
        .set({
          encryptedUrl: encryptSourceUrl(config.authSecret, link.url),
          host: link.host,
          label: body.data.label || null,
          status: 'ok',
          lastError: null,
          failures: 0,
          lastFetchedAt: now,
          // Another link may be another calendar: nothing to compare with on its next fetch.
          lastSuccessAt: now,
          events,
          selection: withSubjectColors(chosen, calendarSubjects(groupedEvents(events, chosen))),
          updatedAt: now,
        })
        .where(eq(calendarSource.id, id))
      return 'replaced'
    })
    if (outcome === 'not_found') return c.json({ error: outcome }, 404)
    if (outcome === 'duplicate') return c.json({ error: outcome }, 409)
    return c.json(await overview(db, config, userId))
  })

  /**
   * The student's choices, short names and colours for one link's subjects and dates. Feeds of single subjects follow
   * courses that are moved to another subject.
   */
  routes.put('/sources/:id/selection', async (c) => {
    const body = selectionBody.safeParse(await readJson(c.req.raw))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const { base, ...next } = body.data
    const userId = c.get('user').id
    const own = isOwnSource(userId, c.req.param('id'))
    return db.transaction(async (tx) => {
      await lockCalendar(tx, userId)
      const [source] = await tx
        .select({ id: calendarSource.id, selection: calendarSource.selection, events: calendarSource.events })
        .from(calendarSource)
        .where(own)
        .for('update')
      if (!source) return c.json({ error: 'not_found' }, 404)
      // Both sides are within the limits, but together they may not be.
      const before = readSelection(source.selection)
      const chosen = calendarSelectionSchema.safeParse(base ? applyChange(before, base, next) : next)
      if (!chosen.success) return c.json({ error: 'invalid_request' }, 400)
      // A subject made by moving a course gets a colour like any other.
      const selection = withSubjectColors(
        chosen.data,
        calendarSubjects(groupedEvents(source.events, chosen.data)),
      )
      await tx.update(calendarSource).set({ selection, updatedAt: new Date() }).where(own)
      await moveFeedSubjects(tx, userId, source.id, movedSubjects(source.events, before, selection))
      return c.json(selection)
    })
  })

  /**
   * Removes a link and its dates. Feeds of only this link go too; mixed ones keep their other links. Removing the
   * last link removes the settings and every feed: subscribed calendars stop receiving dates. The change list keeps
   * only what the other links reported.
   */
  routes.delete('/sources/:id', async (c) => {
    const userId = c.get('user').id
    const removed = await db.transaction(async (tx) => {
      const [account] = await tx
        .select({ changes: calendar.changes })
        .from(calendar)
        .where(eq(calendar.userId, userId))
        .for('update')
      const [source] = await tx
        .delete(calendarSource)
        .where(isOwnSource(userId, c.req.param('id')))
        .returning({ id: calendarSource.id })
      if (!account || !source) return false
      const left = new Set((await linksOf(tx, userId)).map(({ id }) => id))
      if (left.size === 0) {
        await tx.delete(calendar).where(eq(calendar.userId, userId))
        return true
      }
      const own = eq(calendarFeed.userId, userId)
      await tx
        .update(calendarFeed)
        .set({ sourceIds: sql`${calendarFeed.sourceIds} - ${source.id}::text` })
        .where(own)
      await tx.delete(calendarFeed).where(and(own, sql`${calendarFeed.sourceIds} = '[]'::jsonb`))
      const changes = account.changes.filter(({ sourceId }) => sourceId !== undefined && left.has(sourceId))
      await tx.update(calendar).set({ changes, updatedAt: new Date() }).where(eq(calendar.userId, userId))
      return true
    })
    if (!removed) return c.json({ error: 'not_found' }, 404)
    return c.json(await overview(db, config, userId))
  })

  /** Fetches every link again that wasn't fetched in the last minute. */
  routes.post('/refresh', async (c) => {
    const userId = c.get('user').id
    const sources = await linksOf(db, userId)
    if (sources.length === 0) return c.json({ error: 'not_found' }, 404)
    // All at once: one after the other, slow links would add up beyond the proxy's response timeout.
    const refreshed = await Promise.all(
      sources.map(async (source) => {
        const row = await claimSource(db, source.id, MANUAL_REFRESH_MS)
        if (row) await refreshSource(dependencies, row)
        return row !== null
      }),
    )
    if (!refreshed.includes(true)) return c.json({ error: 'too_soon' }, 429)
    return c.json(await overview(db, config, userId))
  })

  /** How dates look in every feed, and change alerts. */
  routes.put('/display', async (c) => {
    const body = displayBody.safeParse(await readJson(c.req.raw))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const { base, ...next } = body.data
    const own = eq(calendar.userId, c.get('user').id)
    return db.transaction(async (tx) => {
      const [account] = await tx
        .select({ settings: calendar.settings })
        .from(calendar)
        .where(own)
        .for('update')
      if (!account) return c.json({ error: 'not_found' }, 404)
      const settings = base ? applyChange(readDisplay(account.settings), base, next) : next
      await tx.update(calendar).set({ settings, updatedAt: new Date() }).where(own)
      return c.json(settings)
    })
  })

  routes.post('/feeds', async (c) => {
    const body = createFeedBody.safeParse(await readJson(c.req.raw))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const userId = c.get('user').id
    return db.transaction(async (tx) => {
      await lockCalendar(tx, userId)
      if (!(await ownSources(tx, userId, body.data.sources))) return c.json({ error: 'invalid_request' }, 400)
      const count = await tx.$count(calendarFeed, eq(calendarFeed.userId, userId))
      if (count >= MAX_FEEDS) return c.json({ error: 'feed_limit', limit: MAX_FEEDS }, 409)
      const [feed] = await tx
        .insert(calendarFeed)
        .values({
          userId,
          name: body.data.name,
          sourceIds: [...new Set(body.data.sources)],
          subjects: body.data.subjects,
        })
        .returning()
      if (!feed) throw new Error('feed insert returned nothing')
      return c.json(feedView(config, feed), 201)
    })
  })

  routes.patch('/feeds/:id', async (c) => {
    const body = updateFeedBody.safeParse(await readJson(c.req.raw))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const userId = c.get('user').id
    const feed = await ownFeed(userId, c.req.param('id'))
    if (!feed) return c.json({ error: 'not_found' }, 404)
    return db.transaction(async (tx) => {
      await lockCalendar(tx, userId)
      if (body.data.sources && !(await ownSources(tx, userId, body.data.sources))) {
        return c.json({ error: 'invalid_request' }, 400)
      }
      const [updated] = await tx
        .update(calendarFeed)
        .set({
          ...(body.data.name !== undefined ? { name: body.data.name } : {}),
          ...(body.data.sources !== undefined ? { sourceIds: [...new Set(body.data.sources)] } : {}),
          ...(body.data.subjects !== undefined ? { subjects: body.data.subjects } : {}),
        })
        .where(eq(calendarFeed.id, feed.id))
        .returning()
      return updated ? c.json(feedView(config, updated)) : c.json({ error: 'not_found' }, 404)
    })
  })

  /** A new URL for the feed; calendars subscribed to the old one stop receiving dates. */
  routes.post('/feeds/:id/new-link', async (c) => {
    const feed = await ownFeed(c.get('user').id, c.req.param('id'))
    if (!feed) return c.json({ error: 'not_found' }, 404)
    const [updated] = await db
      .update(calendarFeed)
      .set({ tokenVersion: sql`${calendarFeed.tokenVersion} + 1` })
      .where(eq(calendarFeed.id, feed.id))
      .returning()
    return updated ? c.json(feedView(config, updated)) : c.json({ error: 'not_found' }, 404)
  })

  routes.delete('/feeds/:id', async (c) => {
    const feed = await ownFeed(c.get('user').id, c.req.param('id'))
    if (!feed) return c.json({ error: 'not_found' }, 404)
    await db.delete(calendarFeed).where(eq(calendarFeed.id, feed.id))
    return c.body(null, 204)
  })

  return routes
}

/** Turns change alerts off with the token from an alert e-mail. Part of /api/notifications/unsubscribe. */
export async function unsubscribeCalendarAlerts(
  db: Database,
  config: Config,
  token: string,
): Promise<boolean> {
  const userId = verifyUnsubscribeToken(config.authSecret, token, 'calendar')
  if (!userId) return false
  // Only this one setting is written, so a change saved at the same moment stays.
  await db
    .update(calendar)
    .set({ settings: sql`${calendar.settings} || '{"changeAlerts": false}'::jsonb`, updatedAt: new Date() })
    .where(eq(calendar.userId, userId))
  return true
}

/**
 * Public: the feeds calendar apps subscribe to, at /<feed id>/<token>.ics. The token is the only protection, so
 * unknown feeds and wrong tokens look the same. Only .ics paths are answered; the rest belongs to the web app.
 */
export function calendarFeedRoutes(db: Database, config: Config) {
  const routes = new Hono<AppEnv>()

  routes.get('/:id/:file{[^/]+\\.ics}', async (c) => {
    const id = c.req.param('id')
    const token = /^([A-Za-z0-9_-]{10,64})\.ics$/.exec(c.req.param('file'))?.[1]
    const notFound = () => c.text('Not found', 404)
    if (!token || !z.uuid().safeParse(id).success) return notFound()
    const [row] = await db
      .select({
        feed: calendarFeed,
        account: { userId: calendar.userId, settings: calendar.settings, updatedAt: calendar.updatedAt },
        locale: user.locale,
      })
      .from(calendarFeed)
      .innerJoin(calendar, eq(calendarFeed.userId, calendar.userId))
      .innerJoin(user, eq(calendar.userId, user.id))
      .where(eq(calendarFeed.id, id))
    if (!row || !isFeedToken(config.authSecret, row.feed.id, row.feed.tokenVersion, token)) return notFound()

    // The ETag comes from everything the file is made of, so a poll that changes nothing skips loading the dates.
    // Times of writing are left out: every sync writes, mostly the same dates. They still set the file's DTSTAMP,
    // hence the weak ETag.
    const { changeAlerts: _, ...display } = readDisplay(row.account.settings)
    const contents = row.feed.sourceIds.length
      ? await db
          .select({
            id: calendarSource.id,
            events: sql<string>`md5(${calendarSource.events}::text)`,
            selection: sql<string>`md5(${calendarSource.selection}::text)`,
          })
          .from(calendarSource)
          .where(
            and(
              eq(calendarSource.userId, row.account.userId),
              inArray(calendarSource.id, row.feed.sourceIds),
            ),
          )
          .orderBy(asc(calendarSource.id))
      : []
    const etag = `W/"${createHash('sha256')
      .update(
        JSON.stringify([
          FEED_FORMAT,
          row.feed.id,
          row.feed.tokenVersion,
          row.feed.name,
          row.feed.sourceIds,
          row.feed.subjects,
          row.locale,
          display,
          config.calendar.refreshMinutes,
          contents,
        ]),
      )
      .digest('base64url')
      .slice(0, 27)}"`
    c.header('ETag', etag)
    c.header('Cache-Control', 'private, max-age=300')
    if (c.req.header('if-none-match') === etag) return c.body(null, 304)

    const sources = (await sourcesOf(db, row.account.userId)).filter((source) =>
      row.feed.sourceIds.includes(source.id),
    )
    const dates = feedDates(row.feed, sources, readDisplay(row.account.settings))
    // The stamp follows the stored data, so the same data gives the same file.
    const stamp = new Date(
      Math.max(row.account.updatedAt.getTime(), ...sources.map((source) => source.updatedAt.getTime())),
    )
    const labels = FEED_LABELS[row.locale === 'en' ? 'en' : 'de']
    // A feed of one subject of one link takes its colour; Apple Calendar uses it when subscribing.
    const [only] = sources
    const subject = row.feed.subjects?.length === 1 ? row.feed.subjects[0] : undefined
    const color =
      sources.length === 1 && only && subject !== undefined
        ? calendarColor(readSelection(only.selection).subjects[subject]?.color)
        : undefined
    const body = renderCalendar(
      {
        name: row.feed.name,
        description: labels.description,
        color: color ? { name: color.name, hex: color.hex } : undefined,
        refreshMinutes: config.calendar.refreshMinutes || 60,
        events: dates.map(({ event, settings }) => ({
          uid: event.uid,
          summary: eventTitle(event, settings, labels),
          start: event.start,
          end: event.end,
          allDay: event.start !== event.end && event.slot.endsWith('|00:00|00:00'),
          location: event.location,
          description: [event.course, event.description].filter(Boolean).join('\n\n'),
          color: calendarColor(settings.subjects[event.subject]?.color)?.name,
        })),
      },
      stamp,
      '-//Study Plan//Calendar feeds//DE',
    )
    c.header('Content-Type', 'text/calendar; charset=utf-8')
    c.header('Content-Disposition', `inline; filename="${row.feed.id}.ics"`)
    return c.body(body)
  })

  return routes
}
