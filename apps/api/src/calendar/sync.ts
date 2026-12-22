import {
  type CalendarChange,
  type CalendarDisplay,
  type CalendarEvent,
  type CalendarSelection,
  type CalendarSettings,
  calendarDisplaySchema,
  calendarSelectionSchema,
  calendarSubjects,
  eventFilter,
  eventTitle,
  groupedEvents,
  linkSettings,
  withSubjectColors,
} from '@study-plan/shared'
import { and, asc, eq, isNull, lt, lte, or, sql } from 'drizzle-orm'
import { purgeChatUsage } from '../chat/settings.ts'
import type { Config } from '../config.ts'
import type { Database } from '../db/connection.ts'
import { calendar, calendarSource, user } from '../db/schema.ts'
import { loggableError } from '../logging.ts'
import { type CalendarChangeItem, calendarChangesMail, type Mailer, mailLocale } from '../mail.ts'
import { UNSUBSCRIBE_PATH, unsubscribeToken } from '../reminders.ts'
import { decryptSourceUrl } from './secrets.ts'
import { type Fetcher, fetchSourceCalendar } from './source.ts'

/** Changes kept for the calendar page. */
const MAX_STORED_CHANGES = 50
/** An empty calendar where there were dates is only believed after this many fetches in a row. */
const EMPTY_CONFIRMATIONS = 3
/** Sources claimed per query; a run keeps claiming until none are due or MAX_BATCHES is reached. */
const BATCH_SIZE = 25
const MAX_BATCHES = 20
/** Links fetched at once within a run. */
const CONCURRENCY = 4
/** A student may fetch again by hand after this long. */
export const MANUAL_REFRESH_MS = 60_000

export interface CalendarDependencies {
  db: Database
  mailer: Mailer
  config: Config
  /** Tests pass a fake; production uses the global fetch. */
  fetcher?: Fetcher
}

export const readDisplay = (value: unknown): CalendarDisplay => {
  const parsed = calendarDisplaySchema.safeParse(value)
  return parsed.success ? parsed.data : calendarDisplaySchema.parse({})
}

/** The stored choices. A single entry that cannot be read is left out; the others must not be lost with it. */
export function readSelection(value: unknown): CalendarSelection {
  const parsed = calendarSelectionSchema.safeParse(value)
  if (parsed.success) return parsed.data
  const fields = new Map(Object.entries(value ?? {}))
  for (const field of new Set(parsed.error.issues.map((issue) => String(issue.path[0])))) {
    const bad = new Set(
      parsed.error.issues.filter(({ path }) => path[0] === field).map(({ path }) => String(path[1] ?? '*')),
    )
    const entries = fields.get(field)
    if (bad.has('*') || typeof entries !== 'object' || entries === null) fields.delete(field)
    else if (Array.isArray(entries))
      fields.set(
        field,
        entries.filter((_, index) => !bad.has(String(index))),
      )
    else fields.set(field, Object.fromEntries(Object.entries(entries).filter(([key]) => !bad.has(key))))
  }
  const repaired = calendarSelectionSchema.safeParse(Object.fromEntries(fields))
  return repaired.success ? repaired.data : calendarSelectionSchema.parse({})
}

/**
 * New dates of known courses keep the subject the course already has. The student's choices and feeds name subjects,
 * so they would no longer apply when a title is read differently than before.
 */
export function keepSubjects(
  previous: readonly CalendarEvent[],
  next: readonly CalendarEvent[],
): CalendarEvent[] {
  const known = new Map(previous.map((event) => [event.course, event.subject]))
  return next.map((event) => ({ ...event, subject: known.get(event.course) || event.subject }))
}

/** Names one date: exports can give several dates of a series the same UID. */
const dateKey = ({ uid, start }: Pick<CalendarEvent, 'uid' | 'start'>) => `${uid}|${start}`

/**
 * What changed between two fetches about dates that are still ahead and that the student keeps. One change per
 * date: a cancellation says more than the time or room it had.
 */
export function diffEvents(
  previous: readonly CalendarEvent[],
  next: readonly CalendarEvent[],
  settings: CalendarSettings,
  now: Date,
): CalendarChange[] {
  const detectedAt = now.toISOString()
  const isIncluded = eventFilter(settings)
  const upcoming = (event: CalendarEvent) => new Date(event.end).getTime() > now.getTime()
  const before = new Map<string, CalendarEvent[]>()
  for (const event of previous) before.set(event.uid, [...(before.get(event.uid) ?? []), event])
  const kept = new Set(next.map(dateKey))
  /** The date as it was: the one at the same time, or else one that is gone from its time and so was moved. */
  const takeOld = (event: CalendarEvent) => {
    const candidates = before.get(event.uid) ?? []
    const same = candidates.findIndex((old) => old.start === event.start)
    const index = same >= 0 ? same : candidates.findIndex((old) => !kept.has(dateKey(old)))
    return index >= 0 ? candidates.splice(index, 1)[0] : undefined
  }
  // Whole days used to be stored without a length; giving them one moves nothing.
  const gotLength = (old: CalendarEvent, event: CalendarEvent) =>
    old.start === old.end && old.start === event.start && old.slot === event.slot
  const changes: CalendarChange[] = []
  const base = (event: CalendarEvent) => ({
    uid: event.uid,
    subject: event.subject,
    course: event.course,
    start: event.start,
    end: event.end,
    location: event.location,
    detectedAt,
  })
  for (const event of next) {
    const old = takeOld(event)
    if (!isIncluded(event)) continue
    if (!old) {
      if (upcoming(event) && !event.cancelled) changes.push({ kind: 'added', ...base(event) })
      continue
    }
    if (!upcoming(event) && !upcoming(old)) continue
    if (!old.cancelled && event.cancelled) changes.push({ kind: 'cancelled', ...base(event) })
    else if (old.cancelled && !event.cancelled) changes.push({ kind: 'restored', ...base(event) })
    else if (event.cancelled) continue
    else if ((old.start !== event.start || old.end !== event.end) && !gotLength(old, event)) {
      changes.push({ kind: 'moved', ...base(event), previousStart: old.start, previousEnd: old.end })
    } else if (old.location !== event.location) {
      changes.push({ kind: 'room', ...base(event), previousLocation: old.location })
    }
  }
  for (const old of [...before.values()].flat()) {
    if (isIncluded(old) && upcoming(old) && !old.cancelled) {
      changes.push({ kind: 'removed', ...base(old) })
    }
  }
  return changes
}

const ALERT_LABELS = { de: { cancelled: 'Entfällt' }, en: { cancelled: 'Cancelled' } }

/** Alert rows: new or removed dates of one course become one row when there are more than two of them. */
export function alertItems(
  changes: readonly CalendarChange[],
  events: readonly CalendarEvent[],
  settings: CalendarSettings,
  locale: 'de' | 'en',
): CalendarChangeItem[] {
  const byDate = new Map(events.map((event) => [dateKey(event), event]))
  const title = (change: CalendarChange) => {
    const event = byDate.get(dateKey(change))
    // Removed dates are gone from the events; their course still names them.
    return event ? eventTitle({ ...event, cancelled: false }, settings, ALERT_LABELS[locale]) : change.course
  }
  const items: CalendarChangeItem[] = []
  const groups = new Map<string, CalendarChange[]>()
  for (const change of changes) {
    if (change.kind === 'added' || change.kind === 'removed') {
      const key = `${change.kind}|${change.course}`
      groups.set(key, [...(groups.get(key) ?? []), change])
    } else {
      const item = {
        kind: change.kind,
        title: title(change),
        start: change.start,
        end: change.end,
        previousStart: change.previousStart,
        previousEnd: change.previousEnd,
        location: change.location,
        previousLocation: change.previousLocation,
      }
      items.push(item)
    }
  }
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.start.localeCompare(b.start))
    const [first] = sorted
    if (!first) continue
    if (sorted.length > 2)
      items.push({ kind: first.kind, title: title(first), start: first.start, count: sorted.length })
    else
      for (const change of sorted)
        items.push({ kind: change.kind, title: title(change), start: change.start })
  }
  return items
}

type SourceRow = typeof calendarSource.$inferSelect
/** A claimed source without its stored dates, which refreshSource reads under lock when it needs them. */
export type ClaimedSource = Pick<
  SourceRow,
  'id' | 'userId' | 'encryptedUrl' | 'failures' | 'lastError' | 'lastSuccessAt'
> & { hasEvents: boolean }

export type RefreshOutcome = 'updated' | 'failed' | 'skipped'

/**
 * Fetches one link, stores its dates and new subjects' colours, records the changes and mails them. The caller must
 * have claimed the source (see claimSource), so two runs never diff the same fetch twice. Failures keep the last good
 * events: a calendar that cannot be read must not empty the student's subscribed calendars. The result is dropped
 * when the student removed or replaced the link meanwhile; every write encrypts it anew, so its ciphertext tells.
 */
export async function refreshSource(
  { db, mailer, config, fetcher }: CalendarDependencies,
  row: ClaimedSource,
  now: Date = new Date(),
): Promise<RefreshOutcome> {
  const url = decryptSourceUrl(config.authSecret, row.encryptedUrl)
  const result = url ? await fetchSourceCalendar(url, fetcher) : ({ ok: false, error: 'not_found' } as const)
  const fail = async (error: NonNullable<SourceRow['lastError']>, failures = row.failures + 1) => {
    const failed = await db
      .update(calendarSource)
      .set({
        status: 'error',
        lastError: error,
        failures,
        lastFetchedAt: now,
        updatedAt: now,
      })
      .where(and(eq(calendarSource.id, row.id), eq(calendarSource.encryptedUrl, row.encryptedUrl)))
      .returning({ id: calendarSource.id })
    return failed.length > 0 ? 'failed' : 'skipped'
  }
  if (!result.ok) return fail(result.error)
  // Other failures in between say nothing about the dates, so only empty answers in a row count.
  const empties = (row.lastError === 'empty' ? row.failures : 0) + 1
  if (result.events.length === 0 && row.hasEvents && empties < EMPTY_CONFIRMATIONS) {
    return fail('empty', empties)
  }

  // The link's dates and colours and the account's change list are written together. Both rows are locked, so two
  // links of one student syncing at once keep each other's changes and the student's edits aren't lost.
  const stored = await db.transaction(async (tx) => {
    const [account] = await tx.select().from(calendar).where(eq(calendar.userId, row.userId)).for('update')
    const [current] = await tx
      .select({
        encryptedUrl: calendarSource.encryptedUrl,
        selection: calendarSource.selection,
        events: calendarSource.events,
      })
      .from(calendarSource)
      .where(eq(calendarSource.id, row.id))
      .for('update')
    if (!account || current?.encryptedUrl !== row.encryptedUrl) return null
    const fetched = keepSubjects(current.events, result.events)
    // New subjects get colours; the student's choices for the link stay. Subjects are the student's grouping.
    const chosen = readSelection(current.selection)
    const grouped = groupedEvents(fetched, chosen)
    const selection = withSubjectColors(chosen, calendarSubjects(grouped))
    await tx
      .update(calendarSource)
      .set({
        status: 'ok',
        lastError: null,
        failures: 0,
        lastFetchedAt: now,
        lastSuccessAt: now,
        events: fetched,
        selection,
        updatedAt: now,
      })
      .where(eq(calendarSource.id, row.id))
    const settings = linkSettings(readDisplay(account.settings), selection)
    // The first fetch of a link has nothing to compare with.
    const changes = row.lastSuccessAt
      ? diffEvents(groupedEvents(current.events, selection), grouped, settings, now).map((change) => ({
          ...change,
          sourceId: row.id,
        }))
      : []
    if (changes.length > 0) {
      await tx
        .update(calendar)
        .set({ changes: [...changes, ...account.changes].slice(0, MAX_STORED_CHANGES), updatedAt: now })
        .where(eq(calendar.userId, row.userId))
    }
    return { events: grouped, settings, changes }
  })
  if (!stored) return 'skipped'
  const { events, settings, changes } = stored

  if (changes.length > 0 && settings.changeAlerts) {
    const [owner] = await db
      .select({ email: user.email, locale: user.locale, verified: user.emailVerified })
      .from(user)
      .where(eq(user.id, row.userId))
    if (owner?.verified) {
      const locale = mailLocale(owner)
      const token = encodeURIComponent(unsubscribeToken(config.authSecret, row.userId, 'calendar'))
      try {
        await mailer.send(
          calendarChangesMail(
            owner.email,
            alertItems(changes, events, settings, locale),
            {
              calendarUrl: `${config.publicUrl}/calendar`,
              unsubscribeUrl: `${config.publicUrl}/unsubscribe?list=calendar&token=${token}`,
              oneClickUrl: `${config.publicUrl}${UNSUBSCRIBE_PATH}?list=calendar&token=${token}`,
            },
            locale,
          ),
        )
      } catch (error) {
        // The changes stay listed on the calendar page; the next alert covers only newer ones.
        console.error('[calendar] change alert failed', loggableError(error))
      }
    }
  }
  return 'updated'
}

/**
 * Marks a source as being fetched, unless it was fetched less than `minAgeMs` ago or another run claimed it
 * first. One statement, so of two runs only one gets it. Returns null when there is nothing to fetch.
 */
export async function claimSource(
  db: Database,
  id: string,
  minAgeMs: number,
  now: Date = new Date(),
): Promise<ClaimedSource | null> {
  const [row] = await db
    .update(calendarSource)
    .set({ lastFetchedAt: now })
    .where(
      and(
        eq(calendarSource.id, id),
        or(
          isNull(calendarSource.lastFetchedAt),
          lte(calendarSource.lastFetchedAt, new Date(now.getTime() - minAgeMs)),
        ),
      ),
    )
    .returning({
      id: calendarSource.id,
      userId: calendarSource.userId,
      encryptedUrl: calendarSource.encryptedUrl,
      failures: calendarSource.failures,
      lastError: calendarSource.lastError,
      lastSuccessAt: calendarSource.lastSuccessAt,
      hasEvents: sql<boolean>`jsonb_array_length(${calendarSource.events}) > 0`,
    })
  return row ?? null
}

/** How long to wait after a fetch: the refresh interval, stretched after failures up to six times. */
const waitAfter = (failures: number, refreshMs: number) => refreshMs * Math.min(1 + failures, 6)

export interface CalendarRun {
  updated: number
  failed: number
}

/** Fetches every source that is due, oldest first. As the most regular job it also clears old chat counters. */
export async function runCalendarSync(
  dependencies: CalendarDependencies,
  now: Date = new Date(),
): Promise<CalendarRun> {
  const { db, config } = dependencies
  await purgeChatUsage(db, now)
  const refreshMs = config.calendar.refreshMinutes * 60_000
  // Same wait as waitAfter, so links in failure backoff are not picked and cannot crowd out due ones.
  const dueBefore = sql`${now.toISOString()}::timestamptz - interval '1 millisecond' * (${refreshMs}::bigint * least(1 + ${calendarSource.failures}, 6))`
  const run: CalendarRun = { updated: 0, failed: 0 }
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const due = await db
      .select({ id: calendarSource.id, failures: calendarSource.failures })
      .from(calendarSource)
      .where(
        or(
          isNull(calendarSource.lastFetchedAt),
          and(
            // No link is due earlier than this; unlike the exact condition it can use the index.
            lt(calendarSource.lastFetchedAt, new Date(now.getTime() - refreshMs)),
            lt(calendarSource.lastFetchedAt, dueBefore),
          ),
        ),
      )
      .orderBy(sql`${calendarSource.lastFetchedAt} asc nulls first`, asc(calendarSource.id))
      .limit(BATCH_SIZE)
    if (due.length === 0) break
    const queue = [...due]
    const worker = async () => {
      for (let candidate = queue.shift(); candidate; candidate = queue.shift()) {
        try {
          const row = await claimSource(db, candidate.id, waitAfter(candidate.failures, refreshMs), now)
          if (!row) continue
          const outcome = await refreshSource(dependencies, row, now)
          if (outcome === 'updated') run.updated++
          else if (outcome === 'failed') run.failed++
        } catch (error) {
          // One broken link must not keep the others from syncing. Database errors quote the student's dates in
          // their message, so only the kind of error is logged.
          run.failed++
          const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined
          console.error(`[calendar] refresh failed: ${cause?.code ?? (error as Error)?.name}`)
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    if (due.length < BATCH_SIZE) break
  }
  return run
}

/** Checks for due calendars every few minutes. Returns a function that stops it and waits for a run in progress. */
export function startCalendarScheduler(
  dependencies: CalendarDependencies,
  tickMs = 5 * 60_000,
): () => Promise<void> {
  let running: Promise<void> | undefined
  const run = async () => {
    try {
      const { updated, failed } = await runCalendarSync(dependencies)
      if (updated > 0 || failed > 0) console.info(`[calendar] ${updated} updated, ${failed} failed`)
    } catch (error) {
      console.error('[calendar] run failed', loggableError(error))
    }
  }
  const tick = () => {
    running ??= run().finally(() => {
      running = undefined
    })
  }
  const first = setTimeout(tick, 15_000)
  const timer = setInterval(tick, tickMs)
  return async () => {
    clearTimeout(first)
    clearInterval(timer)
    await running
  }
}
