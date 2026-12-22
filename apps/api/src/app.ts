import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { csrf } from 'hono/csrf'
import { createMiddleware } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { type Auth, CLIENT_IP_HEADER, forwardCookies } from './auth.ts'
import type { Fetcher } from './calendar/source.ts'
import type { Config } from './config.ts'
import type { Database } from './db/connection.ts'
import type { LlmClient } from './llm/types.ts'
import { loggableError } from './logging.ts'
import type { MonitoredMailer } from './mail.ts'
import { clientIp } from './rate-limit.ts'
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
/**
 * Programme files with the full Modulkatalog details (content, literature, learning outcomes of every module) can
 * exceed 1 MB, and every plan carries its programme. Only preset uploads and plan saves get more room.
 */
const LARGE_BODY_PATH = /^\/api\/(?:admin\/presets(?:\/.*)?|plans(?:\/[^/]+)?)$/
/** The JSON escape of a NUL, which PostgreSQL can store neither in text nor in jsonb. */
const NUL_ESCAPE = /(?<!\\)(?:\\\\)*\\u0000/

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

/**
 * Feed, password-reset and share paths carry a secret token, so the logs show them without it. Hono decodes the
 * path, so control characters are escaped: a request must not forge a log line or send terminal codes.
 */
export function loggedPath(path: string): string {
  if (path.startsWith(`${CALENDAR_FEED_PATH}/`) && path.includes('.ics')) return '[calendar feed]'
  for (const prefix of ['/api/auth/reset-password/', '/api/share/', '/shared/']) {
    if (path.startsWith(prefix)) return `${prefix}[token]`
  }
  return path.replace(/\p{Cc}/gu, (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`)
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

  // Mail clients load the logo from another origin, see mail-layout.ts. Set after secureHeaders below has run.
  app.use('/email-logo.png', async (c, next) => {
    await next()
    c.header('Cross-Origin-Resource-Policy', 'cross-origin')
  })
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
  const csrfProtection = csrf({ origin: config.publicOrigin })
  // One-click unsubscribe requests come from mail clients without an Origin header. The endpoint only turns
  // reminders off and needs a signed token, so a forged request cannot do harm.
  app.use('/api/*', (c, next) => (c.req.path === UNSUBSCRIBE_PATH ? next() : csrfProtection(c, next)))

  const requireUser = createMiddleware<AppEnv>(async (c, next) => {
    const { headers, response: current } = await auth.api.getSession({
      headers: c.req.raw.headers,
      returnHeaders: true,
    })
    forwardCookies(c, headers)
    if (!current) return c.json({ error: 'unauthorized' }, 401)
    c.set('user', { id: current.user.id, email: current.user.email, name: current.user.name })
    await next()
  })

  // Access is checked before the body is read, so strangers cannot make the server buffer uploads.
  for (const area of ['plans', 'account', 'calendar', 'chat']) app.use(`/api/${area}/*`, requireUser)
  app.use('/api/admin/*', requireAdmin(auth, db))

  const tooLarge = (c: Context) => c.json({ error: 'payload_too_large' }, 413)
  const defaultBodyLimit = bodyLimit({ maxSize: MB, onError: tooLarge })
  const largeBodyLimit = bodyLimit({ maxSize: 5 * MB, onError: tooLarge })
  app.use('/api/*', (c, next) =>
    LARGE_BODY_PATH.test(c.req.path) ? largeBodyLimit(c, next) : defaultBodyLimit(c, next),
  )
  app.use('/api/*', async (c, next) => {
    // A clone, because the auth handler and some routes read the raw request themselves.
    if (c.req.raw.body && NUL_ESCAPE.test(await c.req.raw.clone().text())) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    await next()
  })

  app.get('/api/health', (c) => c.json({ status: 'ok' }))
  app.on(['GET', 'POST'], '/api/auth/*', (c) => {
    const headers = new Headers(c.req.raw.headers)
    // Always overwritten, so a client cannot choose the address its requests are counted under.
    headers.set(CLIENT_IP_HEADER, clientIp(headers, config.ipAddressHeaders) ?? 'unknown')
    return auth.handler(new Request(c.req.raw, { headers }))
  })

  app.route('/api/plans', planRoutes(db))
  app.route('/api/plans', planShareRoutes(db, config))
  // Public: anyone with a share link may read the plan's structure.
  app.route('/api/share', publicShareRoutes(db, config))
  app.route('/api/account/notifications', notificationSettingsRoutes(db))
  app.route('/api/account', accountRoutes(db, config))
  app.route('/api/notifications', unsubscribeRoutes(db, config))
  app.route('/api/calendar', calendarRoutes({ db, mailer, config, fetcher: calendarFetcher }))
  app.route('/api/chat', chatRoutes(db, llm))
  // Public: students without an account pick presets on the start page.
  app.route('/api/presets', presetRoutes(db))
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
    if (error instanceof HTTPException) return error.getResponse()
    console.error(`[api] ${c.req.method} ${loggedPath(c.req.path)} failed`, loggableError(error))
    return c.json({ error: 'internal_error' }, 500)
  })

  return app
}
