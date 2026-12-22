/**
 * Bun entry point. Everything runtime-specific lives here: the static file handler comes from hono/bun.
 * A Node entry would use @hono/node-server and its serveStatic instead; the rest of the app is shared.
 */
import { serveStatic } from 'hono/bun'
import { createApp } from './app.ts'
import { createAuth } from './auth.ts'
import { startCalendarScheduler } from './calendar/sync.ts'
import { loadConfig } from './config.ts'
import { openDatabase } from './db/connection.ts'
import { createOpenRouterClient } from './llm/openrouter.ts'
import { createConsoleMailer, createSmtpMailer } from './mail.ts'
import { startReminderScheduler } from './reminders.ts'
import { ensureSuperadmin } from './roles.ts'

const IMMUTABLE = 'public, max-age=31536000, immutable'

const config = loadConfig()
const database = await openDatabase(config.databaseUrl)
await database.migrate()

const mailer = config.smtpUrl ? createSmtpMailer(config.smtpUrl, config.mailFrom) : createConsoleMailer()
const auth = createAuth({ config, db: database.db, mailer })

const superadmin = await ensureSuperadmin(database.db, auth, config.superadmin)
if (superadmin === 'missing' && config.env === 'production') {
  throw new Error('No superadmin yet: set SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD for the first start')
}
if (superadmin === 'created' || superadmin === 'promoted') {
  console.info(`[api] superadmin ${config.superadmin?.email} ${superadmin}`)
}
const llm = config.chat
  ? createOpenRouterClient({
      apiKey: config.chat.apiKey,
      model: config.chat.model,
      baseUrl: config.chat.baseUrl,
      appUrl: config.publicUrl,
      appName: 'Study Plan',
    })
  : undefined

const app = createApp({
  config,
  db: database.db,
  auth,
  mailer,
  llm,
  staticFiles: config.webDist
    ? {
        // Vite puts a content hash in every file name under assets/, so those never change and can be cached
        // for a year. Everything else, index.html above all, is checked again so a deploy shows up at once.
        assets: serveStatic({
          root: config.webDist,
          onFound: (path, c) => {
            c.header('Cache-Control', /[\\/]assets[\\/]/.test(path) ? IMMUTABLE : 'no-cache')
          },
        }),
        index: serveStatic({
          path: `${config.webDist}/index.html`,
          onFound: (_path, c) => {
            c.header('Cache-Control', 'no-cache')
          },
        }),
      }
    : undefined,
})

const stopJobs: (() => void | Promise<void>)[] = []
if (config.reminderIntervalMinutes > 0 && config.env !== 'test') {
  stopJobs.push(
    startReminderScheduler({ db: database.db, mailer, config }, config.reminderIntervalMinutes * 60_000),
  )
}
if (config.calendar.refreshMinutes > 0 && config.env !== 'test') {
  stopJobs.push(startCalendarScheduler({ db: database.db, mailer, config }))
}

const server = Bun.serve({
  port: config.port,
  hostname: config.host,
  fetch: app.fetch,
  // Longer than the slowest answer, a chat question (100 s) behind the proxy's 120 s; Bun's default is 10 s.
  idleTimeout: 130,
})
console.info(
  `[api] listening on http://${config.host ?? 'localhost'}:${server.port} (${config.env}, public URL ${config.publicUrl})`,
)

/** Docker kills the container `stop_timeout` (config/deploy.yml, 35 s) after asking it to stop. */
const DRAIN_MS = 25_000
let stopping = false

async function shutdown() {
  if (stopping) process.exit(1)
  stopping = true
  console.info('[api] stopping')
  const drained = Promise.all([server.stop(), ...stopJobs.map((stop) => stop())])
  await Promise.race([drained, Bun.sleep(DRAIN_MS)])
  await database.close()
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
