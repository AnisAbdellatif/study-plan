import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  addDays,
  dueReminders,
  type PlanModule,
  parseGuestDocument,
  REMINDER_LEAD_DAYS,
} from '@study-plan/shared'
import { and, eq, inArray, lt, sql } from 'drizzle-orm'
import { purgeChatUsage } from './chat/settings.ts'
import type { Config } from './config.ts'
import type { Database } from './db/connection.ts'
import { notificationSetting, plan, reminderDelivery, user } from './db/schema.ts'
import { loggableError } from './logging.ts'
import { type Mailer, mailLocale, type ReminderItem, reminderMail } from './mail.ts'

/** Delivery records are kept this many days after the deadline, then purged. */
const DELIVERY_RETENTION_DAYS = 30
/** The longest withdrawal period the plan schema allows. */
const MAX_WITHDRAWAL_DAYS = 60

export const UNSUBSCRIBE_PATH = '/api/notifications/unsubscribe'

/** Today's calendar date in Germany, YYYY-MM-DD. Deadlines are German calendar dates. */
export function berlinDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** The e-mails a student can turn off from a link: exam reminders, and alerts about calendar changes. */
export type MailingList = 'reminders' | 'calendar'

const MAC_PURPOSES: Record<MailingList, string> = {
  reminders: 'reminder-unsubscribe',
  calendar: 'calendar-alerts-unsubscribe',
}

const unsubscribeMac = (secret: string, userId: string, list: MailingList) =>
  createHmac('sha256', secret).update(`${MAC_PURPOSES[list]}:${userId}`).digest('base64url')

/** A link token that turns one kind of e-mail off without signing in. It stays valid until the auth secret changes. */
export const unsubscribeToken = (secret: string, userId: string, list: MailingList = 'reminders'): string =>
  `${userId}.${unsubscribeMac(secret, userId, list)}`

export function verifyUnsubscribeToken(
  secret: string,
  token: string,
  list: MailingList = 'reminders',
): string | null {
  const separator = token.lastIndexOf('.')
  if (separator <= 0) return null
  const userId = token.slice(0, separator)
  const expected = Buffer.from(unsubscribeMac(secret, userId, list))
  const given = Buffer.from(token.slice(separator + 1))
  return expected.length === given.length && timingSafeEqual(expected, given) ? userId : null
}

export interface ReminderDependencies {
  db: Database
  mailer: Mailer
  config: Config
}

export interface ReminderRun {
  mailsSent: number
  failures: number
}

/**
 * Sends one e-mail per student with every deadline that became due since the last run. Each deadline is
 * claimed in `reminder_delivery` before sending, so concurrent or repeated runs never mail it twice.
 * When sending fails, the claims are released and the next run tries again.
 */
export async function runReminders(
  { db, mailer, config }: ReminderDependencies,
  now: Date = new Date(),
): Promise<ReminderRun> {
  const today = berlinDate(now)
  // Also here, because the calendar sync that clears old chat counters can be switched off.
  await purgeChatUsage(db, now)
  await db
    .delete(reminderDelivery)
    .where(lt(reminderDelivery.eventDate, addDays(today, -DELIVERY_RETENTION_DAYS)))

  // The database picks the plans with an exam date near enough to be due, so most plans are never loaded.
  const examsUntil = addDays(today, MAX_WITHDRAWAL_DAYS + REMINDER_LEAD_DAYS.withdrawal)
  const rows = await db
    .select({ userId: user.id, email: user.email, locale: user.locale, planId: plan.id })
    .from(notificationSetting)
    .innerJoin(user, eq(notificationSetting.userId, user.id))
    .innerJoin(plan, eq(plan.userId, user.id))
    .where(
      and(
        eq(notificationSetting.examReminders, true),
        eq(user.emailVerified, true),
        sql`jsonb_path_exists(${plan.document}, '$.plan.modules[*].examDate ? (@ >= $from && @ <= $until)', jsonb_build_object('from', ${today}::text, 'until', ${examsUntil}::text))`,
      ),
    )

  const byUser = new Map<string, { email: string; locale: string; planIds: string[] }>()
  for (const row of rows) {
    const entry = byUser.get(row.userId) ?? { email: row.email, locale: row.locale, planIds: [] }
    entry.planIds.push(row.planId)
    byUser.set(row.userId, entry)
  }

  const run: ReminderRun = { mailsSent: 0, failures: 0 }
  for (const [userId, { email, locale, planIds }] of byUser) {
    const claimed: string[] = []
    // One student's plan that cannot be claimed or mailed must not stop the reminders of everyone after them.
    try {
      const items = new Map<string, ReminderItem>()
      const plans = await db
        .select({ planId: plan.id, document: plan.document })
        .from(plan)
        .where(inArray(plan.id, planIds))
      for (const row of plans) {
        const parsed = parseGuestDocument(row.document)
        if (!parsed.success) continue
        // Grades are encrypted, so a graded module counts as passed by its recorded result.
        const passed = (module: PlanModule) => module.attempts.some((attempt) => attempt.result === 'passed')
        for (const event of dueReminders(parsed.document.plan, today, undefined, passed)) {
          const [claim] = await db
            .insert(reminderDelivery)
            .values({ planId: row.planId, moduleCode: event.code, kind: event.kind, eventDate: event.date })
            .onConflictDoNothing()
            .returning({ id: reminderDelivery.id })
          if (!claim) continue
          claimed.push(claim.id)
          // The same module in two plans is mentioned once.
          items.set(`${event.kind}|${event.moduleName}|${event.date}`, {
            kind: event.kind,
            moduleName: event.moduleName,
            date: event.date,
          })
        }
      }
      if (items.size === 0) continue

      const token = encodeURIComponent(unsubscribeToken(config.authSecret, userId))
      await mailer.send(
        reminderMail(
          email,
          [...items.values()],
          {
            settingsUrl: `${config.publicUrl}/account`,
            unsubscribeUrl: `${config.publicUrl}/unsubscribe?token=${token}`,
            oneClickUrl: `${config.publicUrl}${UNSUBSCRIBE_PATH}?token=${token}`,
          },
          mailLocale({ locale }),
        ),
      )
      run.mailsSent++
    } catch (error) {
      run.failures++
      if (claimed.length > 0) await db.delete(reminderDelivery).where(inArray(reminderDelivery.id, claimed))
      console.error('[reminders] student skipped, will retry on the next run', loggableError(error))
    }
  }
  return run
}

/**
 * Runs reminders shortly after startup and then every `intervalMs`. Returns a function that stops it and waits for
 * a run in progress: a deadline that is claimed but not mailed yet would otherwise never be mailed.
 */
export function startReminderScheduler(
  dependencies: ReminderDependencies,
  intervalMs: number,
): () => Promise<void> {
  let running: Promise<void> | undefined
  const run = async () => {
    try {
      const { mailsSent, failures } = await runReminders(dependencies)
      if (mailsSent > 0 || failures > 0) {
        console.info(`[reminders] ${mailsSent} e-mails sent, ${failures} failed`)
      }
    } catch (error) {
      console.error('[reminders] run failed', loggableError(error))
    }
  }
  const tick = () => {
    running ??= run().finally(() => {
      running = undefined
    })
  }
  const first = setTimeout(tick, 10_000)
  const timer = setInterval(tick, intervalMs)
  return async () => {
    clearTimeout(first)
    clearInterval(timer)
    await running
  }
}
