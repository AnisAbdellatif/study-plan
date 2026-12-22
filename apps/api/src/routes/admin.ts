import type { CustomPresetFailure } from '@study-plan/shared'
import { and, count, countDistinct, desc, eq, gt, ilike, inArray, isNull, lt, max, sql } from 'drizzle-orm'
import { type Context, Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import { type Auth, forwardCookies } from '../auth.ts'
import {
  type ChatSettings,
  chatDailyLimitSchema,
  chatModelIdSchema,
  chatSettings,
  updateChatSettings,
} from '../chat/settings.ts'
import { chatUsageReport } from '../chat/usage.ts'
import type { Database } from '../db/connection.ts'
import {
  adminAuditLog,
  notificationSetting,
  plan,
  planShare,
  preset,
  reminderDelivery,
  session,
  user,
} from '../db/schema.ts'
import type { LlmCredits, LlmModelInfo } from '../llm/types.ts'
import { type MonitoredMailer, testMail } from '../mail.ts'
import { globalPlanLimit, planLimitSchema, setGlobalPlanLimit } from '../plan-limits.ts'
import { createPasswordAccount, isAdminRole } from '../roles.ts'
import type { AppEnv } from '../types.ts'
import {
  isUniqueViolation,
  parsePresetUpload,
  presetColumns,
  presetExists,
  presetRowId,
  summaryColumns as presetSummaryColumns,
} from './presets.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const AUDIT_RETENTION_DAYS = 365
const USER_PAGE_SIZE = 25
/** Must match the web app, see VERIFIED_CALLBACK in apps/web/src/routes/auth-pages.tsx. */
const VERIFIED_CALLBACK = '/sign-in?verified=1'

type AdminAction = (typeof adminAuditLog.action.enumValues)[number]

/**
 * Admin access for verified accounts with the admin or superadmin role. Session and role are read from the
 * database on every request, so revoking either takes effect immediately. Everyone else, signed in or not, gets the same 404 as
 * an unknown route, so the dashboard's existence is not advertised.
 */
export function requireAdmin(auth: Auth, db: Database) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const { headers, response: current } = await auth.api.getSession({
      headers: c.req.raw.headers,
      query: { disableCookieCache: true },
      returnHeaders: true,
    })
    if (!current) return c.json({ error: 'not_found' }, 404)
    const [row] = await db.select({ role: user.role }).from(user).where(eq(user.id, current.user.id))
    if (!isAdminRole(row?.role)) return c.json({ error: 'not_found' }, 404)
    // Admins need a confirmed address; the superadmin never needs verification.
    if (row.role !== 'superadmin' && !current.user.emailVerified) return c.json({ error: 'not_found' }, 404)
    c.set('user', { id: current.user.id, email: current.user.email, name: current.user.name })
    c.set('adminRole', row.role)
    forwardCookies(c, headers)
    await next()
  })
}

const superadminOnly = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('adminRole') !== 'superadmin') return c.json({ error: 'requires_superadmin' }, 403)
  await next()
})

const roleChangeSchema = z.object({ role: z.enum(['admin', 'user']) })
const settingsSchema = z.object({ maxPlansPerUser: planLimitSchema })
const chatSettingsSchema = z.object({
  enabled: z.boolean(),
  dailyLimit: chatDailyLimitSchema,
  /** Null returns to OPENROUTER_MODEL; left out keeps the current choice. */
  model: chatModelIdSchema.nullable().optional(),
  /** Confirms a model that is not free to use. */
  acceptPaid: z.boolean().default(false),
})
const modelCheckSchema = z.object({ model: chatModelIdSchema })
/** Null returns the account to the global limit. */
const userPlanLimitSchema = z.object({ planLimit: planLimitSchema.nullable() })
const unlimitedChatSchema = z.object({ unlimitedChat: z.boolean() })
/** Audit target for changes that concern every account rather than one. */
const SETTINGS_TARGET = 'settings'

const createAdminSchema = z.object({
  email: z.email().max(254),
  name: z.string().trim().min(1).max(100).optional(),
  password: z.string().min(10).max(128),
})

const readJson = async (c: Context<AppEnv>): Promise<unknown> => {
  try {
    return await c.req.json()
  } catch {
    return null
  }
}

/** Escapes LIKE wildcards so a search for "a_b" matches literally. */
const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`

/**
 * A field of the plan's preset snapshot. The field name is inlined rather than bound: GROUP BY only matches the
 * selected expression when both are textually identical. Only the fixed names below are ever passed in.
 */
const presetField = (field: 'id' | 'programmeName' | 'universityName' | 'poVersion') =>
  sql<string>`${plan.document}->'plan'->'preset'->>${sql.raw(`'${field}'`)}`

/** Operator tools. Shows account metadata and counts, never grades or plan contents. */
export function adminRoutes(
  db: Database,
  auth: Auth,
  mailer: MonitoredMailer,
  publicUrl: string,
  /** Whether an API key is configured and which model it uses; the key itself never leaves the server. */
  chat: {
    configured: boolean
    model: string | null
    credits?: (signal?: AbortSignal) => Promise<LlmCredits>
    describeModel?: (id: string, signal?: AbortSignal) => Promise<LlmModelInfo | null>
  },
) {
  const routes = new Hono<AppEnv>()

  /** Writes the audit entry. A change passes its transaction, so neither is saved without the other. */
  const audit = async (tx: Database, c: Context<AppEnv>, action: AdminAction, targetUserId: string) => {
    await tx
      .delete(adminAuditLog)
      .where(lt(adminAuditLog.createdAt, new Date(Date.now() - AUDIT_RETENTION_DAYS * DAY_MS)))
    await tx.insert(adminAuditLog).values({ adminEmail: c.get('user').email, action, targetUserId })
  }

  /**
   * The target account, or a response to return instead. Admins manage their own account on the account page.
   * The superadmin is off limits for everyone, and only the superadmin may act on other admins.
   */
  const target = async (c: Context<AppEnv>) => {
    const [row] = await db
      .select({ id: user.id, email: user.email, emailVerified: user.emailVerified, role: user.role })
      .from(user)
      .where(eq(user.id, c.req.param('id') ?? ''))
    if (!row) return { response: c.json({ error: 'not_found' }, 404) }
    if (row.id === c.get('user').id) return { response: c.json({ error: 'cannot_modify_self' }, 409) }
    if (row.role === 'superadmin') return { response: c.json({ error: 'protected_account' }, 403) }
    if (row.role === 'admin' && c.get('adminRole') !== 'superadmin') {
      return { response: c.json({ error: 'requires_superadmin' }, 403) }
    }
    return { row }
  }

  routes.get('/me', (c) => c.json({ email: c.get('user').email, role: c.get('adminRole') }))

  routes.get('/stats', async (c) => {
    const since = new Date(Date.now() - 30 * DAY_MS)
    const [users] = await db
      .select({
        total: count(),
        verified: count(sql`case when ${user.emailVerified} then 1 end`),
        // gt() encodes the date through the column; a bare Date in sql`` reaches postgres-js unencoded and fails.
        newLast30Days: count(sql`case when ${gt(user.createdAt, since)} then 1 end`),
      })
      .from(user)
    const [active] = await db
      .select({ value: countDistinct(session.userId) })
      .from(session)
      .where(gt(session.updatedAt, since))
    const [plans] = await db.select({ value: count() }).from(plan)
    const presetId = presetField('id')
    const programmeName = presetField('programmeName')
    const universityName = presetField('universityName')
    const poVersion = presetField('poVersion')
    const byPreset = await db
      .select({ presetId, programmeName, universityName, poVersion, plans: count() })
      .from(plan)
      .groupBy(presetId, programmeName, universityName, poVersion)
      .orderBy(desc(count()), presetId)
    const [shares] = await db.select({ value: count() }).from(planShare).where(isNull(planShare.revokedAt))
    const [reminders] = await db
      .select({ value: count() })
      .from(notificationSetting)
      .where(eq(notificationSetting.examReminders, true))
    const [sent] = await db
      .select({ value: count() })
      .from(reminderDelivery)
      .where(gt(reminderDelivery.sentAt, since))

    c.header('Cache-Control', 'no-store')
    return c.json({
      users: {
        total: users?.total ?? 0,
        verified: users?.verified ?? 0,
        newLast30Days: users?.newLast30Days ?? 0,
        activeLast30Days: active?.value ?? 0,
      },
      plans: { total: plans?.value ?? 0, byPreset },
      shares: { active: shares?.value ?? 0 },
      reminders: { enabled: reminders?.value ?? 0, sentLast30Days: sent?.value ?? 0 },
    })
  })

  routes.get('/users', async (c) => {
    const query = (c.req.query('q') ?? '').trim().slice(0, 200)
    const adminsOnly = c.req.query('role') === 'admin'
    const rows = await db
      .select({
        id: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        role: user.role,
        planLimit: user.planLimit,
        unlimitedChat: user.unlimitedChat,
        createdAt: user.createdAt,
      })
      .from(user)
      .where(
        and(
          query ? ilike(user.email, likePattern(query)) : undefined,
          adminsOnly ? inArray(user.role, ['admin', 'superadmin']) : undefined,
        ),
      )
      .orderBy(desc(user.createdAt))
      .limit(USER_PAGE_SIZE)
    const ids = rows.map((row) => row.id)
    if (ids.length === 0) return c.json({ users: [] })

    const planCounts = await db
      .select({ userId: plan.userId, value: count() })
      .from(plan)
      .where(inArray(plan.userId, ids))
      .groupBy(plan.userId)
    const shareCounts = await db
      .select({ userId: plan.userId, value: count() })
      .from(planShare)
      .innerJoin(plan, eq(planShare.planId, plan.id))
      .where(and(inArray(plan.userId, ids), isNull(planShare.revokedAt)))
      .groupBy(plan.userId)
    const lastActive = await db
      .select({ userId: session.userId, value: max(session.updatedAt) })
      .from(session)
      .where(inArray(session.userId, ids))
      .groupBy(session.userId)
    const reminders = await db
      .select({ userId: notificationSetting.userId })
      .from(notificationSetting)
      .where(and(inArray(notificationSetting.userId, ids), eq(notificationSetting.examReminders, true)))

    const lookup = <T extends { userId: string }>(list: T[]) =>
      new Map(list.map((item) => [item.userId, item]))
    const planBy = lookup(planCounts)
    const shareBy = lookup(shareCounts)
    const activeBy = lookup(lastActive)
    const reminderUsers = new Set(reminders.map((item) => item.userId))

    c.header('Cache-Control', 'no-store')
    return c.json({
      users: rows.map((row) => ({
        ...row,
        lastActiveAt: activeBy.get(row.id)?.value ?? null,
        plans: planBy.get(row.id)?.value ?? 0,
        activeShares: shareBy.get(row.id)?.value ?? 0,
        reminders: reminderUsers.has(row.id),
      })),
    })
  })

  routes.get('/settings', async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json({ maxPlansPerUser: await globalPlanLimit(db) })
  })

  routes.put('/settings', async (c) => {
    const body = settingsSchema.safeParse(await readJson(c))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    await db.transaction(async (tx) => {
      await setGlobalPlanLimit(tx, body.data.maxPlansPerUser)
      await audit(tx, c, 'update_settings', SETTINGS_TARGET)
    })
    return c.json({ maxPlansPerUser: body.data.maxPlansPerUser })
  })

  const chatView = (settings: ChatSettings) => ({
    enabled: settings.enabled,
    dailyLimit: settings.dailyLimit,
    configured: chat.configured,
    /** The model the assistant uses now. */
    model: chat.configured ? (settings.model ?? chat.model) : null,
    customModel: settings.model,
    defaultModel: chat.model,
  })

  /** Looks a model up with the provider. Returns the response to send instead when it can't serve the chat. */
  const verifyModel = async (c: Context<AppEnv>, id: string) => {
    if (!chat.describeModel) return { response: c.json({ error: 'model_check_unavailable' }, 503) }
    let info: LlmModelInfo | null
    try {
      info = await chat.describeModel(id, c.req.raw.signal)
    } catch {
      return { response: c.json({ error: 'model_check_failed' }, 502) }
    }
    if (!info) return { response: c.json({ error: 'unknown_model' }, 400) }
    if (info.providers === 0) return { response: c.json({ error: 'model_unavailable', model: info }, 400) }
    // The assistant looks everything up through tools; a model without them could only guess.
    if (!info.supportsTools) return { response: c.json({ error: 'model_without_tools', model: info }, 400) }
    return { info }
  }

  routes.get('/chat', async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(chatView(await chatSettings(db)))
  })

  /** Checks a model id before an admin saves it: whether it exists, supports tools, and what it costs. */
  routes.post('/chat/model-check', async (c) => {
    const body = modelCheckSchema.safeParse(await readJson(c))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const { info, response } = await verifyModel(c, body.data.model)
    if (!info) return response
    return c.json({ model: info })
  })

  /** Questions, tokens and cost of the study assistant, plus the key's spending as the provider reports it. */
  routes.get('/chat/usage', async (c) => {
    c.header('Cache-Control', 'no-store')
    const report = await chatUsageReport(db)
    if (!chat.credits) return c.json({ ...report, credits: null, creditsStatus: 'unsupported' })
    try {
      return c.json({ ...report, credits: await chat.credits(c.req.raw.signal), creditsStatus: 'ok' })
    } catch {
      return c.json({ ...report, credits: null, creditsStatus: 'error' })
    }
  })

  routes.put('/chat', async (c) => {
    const body = chatSettingsSchema.safeParse(await readJson(c))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const current = await chatSettings(db)
    const model = body.data.model === undefined ? current.model : body.data.model
    if (model !== null && model !== current.model) {
      const { info, response } = await verifyModel(c, model)
      if (!info) return response
      // A paid model spends the OpenRouter credit, so the admin confirms it explicitly.
      if (!info.free && !body.data.acceptPaid) return c.json({ error: 'model_not_free', model: info }, 409)
    }
    const next: ChatSettings = { enabled: body.data.enabled, dailyLimit: body.data.dailyLimit, model }
    await db.transaction(async (tx) => {
      await updateChatSettings(tx, next)
      await audit(tx, c, 'update_chat_settings', SETTINGS_TARGET)
    })
    return c.json(chatView(next))
  })

  /** The account's own plan limit. Existing plans above a lowered limit stay; the account can't add more. */
  routes.put('/users/:id/plan-limit', async (c) => {
    const body = userPlanLimitSchema.safeParse(await readJson(c))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const { row, response } = await target(c)
    if (!row) return response
    await db.transaction(async (tx) => {
      await tx
        .update(user)
        .set({ planLimit: body.data.planLimit, updatedAt: new Date() })
        .where(eq(user.id, row.id))
      await audit(tx, c, 'set_plan_limit', row.id)
    })
    return c.json({ planLimit: body.data.planLimit })
  })

  /** Lets one account ask the study assistant without the daily limit, or returns it to the limit. */
  routes.put('/users/:id/unlimited-chat', async (c) => {
    const body = unlimitedChatSchema.safeParse(await readJson(c))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const { row, response } = await target(c)
    if (!row) return response
    await db.transaction(async (tx) => {
      await tx
        .update(user)
        .set({ unlimitedChat: body.data.unlimitedChat, updatedAt: new Date() })
        .where(eq(user.id, row.id))
      await audit(tx, c, 'set_unlimited_chat', row.id)
    })
    return c.json({ unlimitedChat: body.data.unlimitedChat })
  })

  routes.post('/users/:id/verification-email', async (c) => {
    const { row, response } = await target(c)
    if (!row) return response
    if (row.emailVerified) return c.json({ error: 'already_verified' }, 409)
    await auth.api.sendVerificationEmail({ body: { email: row.email, callbackURL: VERIFIED_CALLBACK } })
    await audit(db, c, 'send_verification_email', row.id)
    return c.json({ sent: true })
  })

  routes.post('/users/:id/revoke-shares', async (c) => {
    const { row, response } = await target(c)
    if (!row) return response
    const revoked = await db.transaction(async (tx) => {
      const rows = await tx
        .update(planShare)
        .set({ revokedAt: new Date() })
        .where(
          and(
            isNull(planShare.revokedAt),
            inArray(planShare.planId, tx.select({ id: plan.id }).from(plan).where(eq(plan.userId, row.id))),
          ),
        )
        .returning({ id: planShare.id })
      await audit(tx, c, 'revoke_shares', row.id)
      return rows
    })
    return c.json({ revoked: revoked.length })
  })

  routes.post('/users/:id/sign-out', async (c) => {
    const { row, response } = await target(c)
    if (!row) return response
    const sessions = await db.transaction(async (tx) => {
      const rows = await tx.delete(session).where(eq(session.userId, row.id)).returning({ id: session.id })
      await audit(tx, c, 'sign_out', row.id)
      return rows
    })
    return c.json({ sessions: sessions.length })
  })

  routes.delete('/users/:id', async (c) => {
    const { row, response } = await target(c)
    if (!row) return response
    // Sessions, plans, share links and reminder settings cascade with the user row.
    await db.transaction(async (tx) => {
      await tx.delete(user).where(eq(user.id, row.id))
      await audit(tx, c, 'delete_user', row.id)
    })
    return c.body(null, 204)
  })

  routes.put('/users/:id/role', superadminOnly, async (c) => {
    const body = roleChangeSchema.safeParse(await readJson(c))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const { row, response } = await target(c)
    if (!row) return response
    if (row.role === body.data.role) return c.json({ role: row.role })
    if (body.data.role === 'admin' && !row.emailVerified) return c.json({ error: 'not_verified' }, 409)
    const { role } = body.data
    await db.transaction(async (tx) => {
      await tx.update(user).set({ role, updatedAt: new Date() }).where(eq(user.id, row.id))
      await audit(tx, c, role === 'admin' ? 'grant_admin' : 'revoke_admin', row.id)
    })
    return c.json({ role })
  })

  /** A new, already verified admin account. The superadmin hands over the password, which the admin can reset. */
  routes.post('/admins', superadminOnly, async (c) => {
    const body = createAdminSchema.safeParse(await readJson(c))
    if (!body.success) return c.json({ error: 'invalid_request' }, 400)
    const email = body.data.email.toLowerCase()
    const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, email))
    if (existing) return c.json({ error: 'user_exists' }, 409)
    // The new admin starts with the language of whoever sets the account up, not with the German default.
    const [creator] = await db
      .select({ locale: user.locale })
      .from(user)
      .where(eq(user.id, c.get('user').id))
    const id = await db.transaction(async (tx) => {
      const created = await createPasswordAccount(tx, auth, {
        email,
        name: body.data.name ?? email.split('@')[0] ?? email,
        password: body.data.password,
        role: 'admin',
        locale: creator?.locale,
      })
      await audit(tx, c, 'create_admin', created)
      return created
    })
    return c.json({ id, email, role: 'admin' }, 201)
  })

  /** Mail delivery since the last start: transport, server (no password), last success and failure. */
  routes.get('/mail', (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(mailer.status())
  })

  /** Connects and logs in to the mail server without sending. */
  routes.post('/mail/verify', async (c) => c.json(await mailer.verify()))

  /** Sends a test e-mail to the signed-in admin's own address. */
  routes.post('/mail/test', async (c) => {
    const self = c.get('user')
    try {
      await mailer.send(testMail(self.email, publicUrl))
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) })
    } finally {
      await audit(db, c, 'send_test_email', self.id)
    }
    return c.json({ ok: true, to: self.email })
  })

  /*
   * Presets. The body is the programme file itself (programme.json), validated like a file loaded on the start
   * page. University, programme, degree and PO version come from the file.
   */
  const invalidPreset = (c: Context<AppEnv>, failure: CustomPresetFailure) =>
    c.json({ error: 'invalid_preset', reason: failure.reason, issues: failure.issues }, 400)
  const presetExistsResponse = (c: Context<AppEnv>) => c.json({ error: 'preset_exists' }, 409)

  routes.post('/presets', async (c) => {
    const id = crypto.randomUUID()
    const parsed = parsePresetUpload(await c.req.text(), id)
    if (!parsed.success) return invalidPreset(c, parsed)
    if (await presetExists(db, parsed.preset)) return presetExistsResponse(c)
    let created: unknown
    try {
      created = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(preset)
          .values({ id, ...presetColumns(parsed.preset) })
          .returning(presetSummaryColumns)
        await audit(tx, c, 'create_preset', id)
        return row
      })
    } catch (error) {
      if (isUniqueViolation(error)) return presetExistsResponse(c)
      throw error
    }
    return c.json({ preset: created, warnings: parsed.warnings }, 201)
  })

  /** Replaces the data and keeps the id, so plans created from the preset still point at it. */
  routes.put('/presets/:id', async (c) => {
    const id = presetRowId(c)
    const [existing] = id ? await db.select({ id: preset.id }).from(preset).where(eq(preset.id, id)) : []
    if (!id || !existing) return c.json({ error: 'not_found' }, 404)
    const parsed = parsePresetUpload(await c.req.text(), id)
    if (!parsed.success) return invalidPreset(c, parsed)
    if (await presetExists(db, parsed.preset, id)) return presetExistsResponse(c)
    let updated: { id: string } | undefined
    try {
      updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(preset)
          .set({ ...presetColumns(parsed.preset), updatedAt: new Date() })
          .where(eq(preset.id, id))
          .returning(presetSummaryColumns)
        if (row) await audit(tx, c, 'update_preset', id)
        return row
      })
    } catch (error) {
      if (isUniqueViolation(error)) return presetExistsResponse(c)
      throw error
    }
    // Deleted by someone else in the meantime.
    if (!updated) return c.json({ error: 'not_found' }, 404)
    return c.json({ preset: updated, warnings: parsed.warnings })
  })

  /** Plans created from a deleted preset keep working: each plan carries its own copy of the programme data. */
  routes.delete('/presets/:id', async (c) => {
    const id = presetRowId(c)
    if (!id) return c.json({ error: 'not_found' }, 404)
    const deleted = await db.transaction(async (tx) => {
      const [row] = await tx.delete(preset).where(eq(preset.id, id)).returning({ id: preset.id })
      if (row) await audit(tx, c, 'delete_preset', id)
      return row
    })
    if (!deleted) return c.json({ error: 'not_found' }, 404)
    return c.body(null, 204)
  })

  routes.get('/audit', async (c) => {
    const entries = await db.select().from(adminAuditLog).orderBy(desc(adminAuditLog.createdAt)).limit(50)
    return c.json({ entries })
  })

  return routes
}
