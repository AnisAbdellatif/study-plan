import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { csrf } from 'hono/csrf'
import { createMiddleware } from 'hono/factory'
import { secureHeaders } from 'hono/secure-headers'
import type { Auth } from './auth.ts'
import type { Fetcher } from './calendar/source.ts'
import type { Config } from './config.ts'
import type { Database } from './db/connection.ts'
import type { LlmClient } from './llm/types.ts'
import type { MonitoredMailer } from './mail.ts'
import { UNSUBSCRIBE_PATH } from './reminders.ts'
import { accountRoutes } from './routes/account.ts'
import { adminRoutes, requireAdmin } from './routes/admin.ts'
import { CALENDAR_FEED_PATH, calendarFeedRoutes, calendarRoutes } from './routes/calendar.ts'
import { chatRoutes } from './routes/chat.ts'
import { contactRoutes } from './routes/contact.ts'
import { notificationSettingsRoutes, unsubscribeRoutes } from './routes/notifications.ts'
import { planRoutes } from './routes/plans.ts'
import { presetRoutes } from './routes/presets.ts'
import { planShareRoutes, publicShareRoutes } from './routes/shares.ts'
import type { AppEnv } from './types.ts'

const MB = 1024 * 1024
const ADMIN_PRESETS_PATH = '/api/admin/presets'

export interface AppDependencies {
  config: Config
  db: Database
  auth: Auth
  /** The mailer Better Auth and reminders use; the admin dashboard shows its status. */
  mailer: MonitoredMailer
  /** The study assistant's language model; without one the chat reports itself unavailable. */
  llm?: LlmClient
  /** Runtime-specific static file handlers for the built web app, see main.ts. */
  staticFiles?: { assets: MiddlewareHandler; index: MiddlewareHandler }
  /** How calendar links are fetched; tests pass a fake. */
  calendarFetcher?: Fetcher
}

/** Feed, password-reset and share paths carry a secret token, so the request log shows them without it. */
export function loggedPath(path: string): string {
  if (path.startsWith(`${CALENDAR_FEED_PATH}/`) && path.endsWith('.ics')) return '[calendar feed]'
  if (path.startsWith('/api/auth/reset-password/')) return '/api/auth/reset-password/[token]'
  if (path.startsWith('/api/share/')) return '/api/share/[token]'
  return path
}

export function createApp({ config, db, auth, mailer, llm, staticFiles, calendarFetcher }: AppDependencies) {
  const app = new Hono<AppEnv>()

  if (config.env !== 'test') {
    app.use('*', async (c, next) => {
      const started = performance.now()
      await next()
      // Method, path and status only: no IP addresses, query strings or bodies in the logs.
      console.info(
        `[api] ${c.req.method} ${loggedPath(c.req.path)} ${c.res.status} ${Math.round(performance.now() - started)}ms`,
      )
    })
  }

  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // React sets inline style attributes for progress bar widths.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      referrerPolicy: 'strict-origin-when-cross-origin',
    }),
  )
  const tooLarge = (c: Context) => c.json({ error: 'payload_too_large' }, 413)
  const defaultBodyLimit = bodyLimit({ maxSize: MB, onError: tooLarge })
  // Programme files with the full Modulkatalog details (content, literature, learning outcomes of every module)
  // can exceed 1 MB. Only the admin preset uploads get more room; requireAdmin still runs before the body is read.
  const presetUploadLimit = bodyLimit({ maxSize: 5 * MB, onError: tooLarge })
  app.use('/api/*', (c, next) =>
    c.req.path === ADMIN_PRESETS_PATH || c.req.path.startsWith(`${ADMIN_PRESETS_PATH}/`)
      ? presetUploadLimit(c, next)
      : defaultBodyLimit(c, next),
  )
  const csrfProtection = csrf({ origin: config.publicOrigin })
  // One-click unsubscribe requests come from mail clients without an Origin header. The endpoint only turns
  // reminders off and needs a signed token, so a forged request cannot do harm.
  app.use('/api/*', (c, next) => (c.req.path === UNSUBSCRIBE_PATH ? next() : csrfProtection(c, next)))

  app.get('/api/health', (c) => c.json({ status: 'ok' }))
  app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw))

  const requireUser = createMiddleware<AppEnv>(async (c, next) => {
    const current = await auth.api.getSession({ headers: c.req.raw.headers })
    if (!current) return c.json({ error: 'unauthorized' }, 401)
    c.set('user', { id: current.user.id, email: current.user.email, name: current.user.name })
    await next()
  })

  app.use('/api/plans', requireUser)
  app.use('/api/plans/*', requireUser)
  app.route('/api/plans', planRoutes(db))
  app.route('/api/plans', planShareRoutes(db, config))
  // Public: anyone with a share link may read the plan's structure.
  app.route('/api/share', publicShareRoutes(db, config))
  app.use('/api/account/*', requireUser)
  app.route('/api/account/notifications', notificationSettingsRoutes(db))
  app.route('/api/account', accountRoutes(db, config))
  app.route('/api/notifications', unsubscribeRoutes(db, config))
  app.use('/api/calendar', requireUser)
  app.use('/api/calendar/*', requireUser)
  app.route('/api/calendar', calendarRoutes({ db, mailer, config, fetcher: calendarFetcher }))
  app.use('/api/chat', requireUser)
  app.use('/api/chat/*', requireUser)
  app.route('/api/chat', chatRoutes(db, llm))
  // Public: students without an account pick presets on the start page.
  app.route('/api/presets', presetRoutes(db))
  app.use('/api/admin/*', requireAdmin(auth, db))
  app.route(
    '/api/admin',
    adminRoutes(db, auth, mailer, config.publicUrl, {
      configured: llm !== undefined,
      model: llm?.model ?? null,
      credits: llm?.credits?.bind(llm),
      describeModel: llm?.describeModel?.bind(llm),
    }),
  )
  // Public: the contact form, limited per client.
  app.route('/api/contact', contactRoutes(config, mailer))
  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))
  // Public: calendar feeds, next to the calendar page of the web app, which keeps every other /calendar path.
  app.route(CALENDAR_FEED_PATH, calendarFeedRoutes(db, config))

  if (staticFiles) {
    app.use('/*', staticFiles.assets)
    app.get('*', staticFiles.index)
  }

  app.onError((error, c) => {
    console.error(`[api] ${c.req.method} ${c.req.path} failed`, error)
    return c.json({ error: 'internal_error' }, 500)
  })

  return app
}
