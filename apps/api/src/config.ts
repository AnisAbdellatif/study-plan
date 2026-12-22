import { z } from 'zod'

const DEVELOPMENT_SECRET = 'development-only-secret-never-use-in-production'

/** A capable, inexpensive model on OpenRouter; override with OPENROUTER_MODEL. */
export const DEFAULT_CHAT_MODEL = 'anthropic/claude-haiku-4.5'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** The address to listen on. Unset, development stays on this computer and production listens on all of them. */
  API_HOST: z.string().optional(),
  /** postgres://… for PostgreSQL, pglite://<directory> for an embedded database, pglite://memory for tests. */
  DATABASE_URL: z.string().min(1).default('pglite://.data/pglite'),
  /** The origin students open in the browser. E-mail links and cookie security derive from it. */
  PUBLIC_URL: z.url().default('http://localhost:5173'),
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  /** SMTP connection URL, e.g. smtps://user:password@mail.example.org:465. Without it, e-mails are only logged. */
  SMTP_URL: z.string().min(1).optional(),
  MAIL_FROM: z.string().min(3).default('Study Plan <noreply@localhost>'),
  /** The mailbox the contact form writes to. Replies go straight to the sender through Reply-To. */
  CONTACT_EMAIL: z.email().default('contact@study-plan.de'),
  /** Directory with the built web app. When set, the API serves it as well. */
  WEB_DIST: z.string().min(1).optional(),
  /**
   * Behind a reverse proxy: the header carrying the client IP, e.g. x-forwarded-for. Needed for per-IP rate
   * limiting; only set it when the proxy overwrites the header, otherwise clients could spoof it.
   */
  IP_ADDRESS_HEADER: z.string().min(1).optional(),
  /** How often reminder e-mails are checked, in minutes. 0 turns reminders off for this process. */
  REMINDER_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(60),
  /**
   * The superadmin account created on first start. Both settings are only needed until it exists. Change the
   * password afterwards through the normal password reset.
   */
  SUPERADMIN_EMAIL: z.email().optional(),
  SUPERADMIN_PASSWORD: z.string().min(10).max(128).optional(),
  SUPERADMIN_NAME: z.string().trim().min(1).max(100).default('Superadmin'),
  /** OpenRouter API key for the study assistant. Without it the assistant is off. */
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODEL: z.string().optional(),
  /** Only for tests or a compatible proxy; defaults to OpenRouter itself. */
  OPENROUTER_BASE_URL: z.url().optional(),
  /** Comma-separated Stud.IP hosts whose calendar links students may add. The server fetches nothing else. */
  CALENDAR_SOURCE_HOSTS: z.string().default('studip.uni-hannover.de'),
  /** How often each calendar is fetched again, in minutes. 0 turns fetching off for this process. */
  CALENDAR_REFRESH_MINUTES: z.coerce.number().int().min(0).max(1440).default(60),
})

/** Local development only, so a fresh checkout has a working admin account. */
const DEVELOPMENT_SUPERADMIN = { email: 'admin@example.com', password: 'development-admin-password' }

export interface Config {
  env: 'development' | 'test' | 'production'
  port: number
  /** Undefined listens on every address. */
  host: string | undefined
  databaseUrl: string
  /** Without trailing slash, e.g. https://plan.example.org */
  publicUrl: string
  publicOrigin: string
  authSecret: string
  smtpUrl: string | undefined
  mailFrom: string
  contactEmail: string
  webDist: string | undefined
  ipAddressHeaders: string[] | undefined
  /** 0 when reminders are off. */
  reminderIntervalMinutes: number
  /** Seed for the superadmin account; undefined when unset outside development. */
  superadmin: { email: string; password: string; name: string } | undefined
  /** The study assistant's model access; undefined without an API key. */
  chat: { apiKey: string; model: string; baseUrl: string | undefined } | undefined
  calendar: {
    sourceHosts: string[]
    /** 0 when fetching is off. */
    refreshMinutes: number
  }
}

export function loadConfig(environment: Record<string, string | undefined> = process.env): Config {
  // Compose passes unset variables as empty strings; those mean "not set".
  const source = Object.fromEntries(Object.entries(environment).filter(([, value]) => value !== ''))
  const env = envSchema.parse(source)

  if (env.NODE_ENV === 'production') {
    const missing = [
      env.BETTER_AUTH_SECRET ? null : 'BETTER_AUTH_SECRET',
      env.SMTP_URL ? null : 'SMTP_URL',
      source.DATABASE_URL ? null : 'DATABASE_URL',
      source.PUBLIC_URL ? null : 'PUBLIC_URL',
    ].filter((name): name is string => name !== null)
    if (missing.length > 0) throw new Error(`Missing required production settings: ${missing.join(', ')}`)
    if (!env.IP_ADDRESS_HEADER)
      console.warn('[config] IP_ADDRESS_HEADER is unset: every visitor shares one rate-limit bucket')
  }

  const superadminEmail =
    env.SUPERADMIN_EMAIL ?? (env.NODE_ENV === 'development' ? DEVELOPMENT_SUPERADMIN.email : undefined)
  const superadminPassword =
    env.SUPERADMIN_PASSWORD ?? (env.NODE_ENV === 'development' ? DEVELOPMENT_SUPERADMIN.password : undefined)

  return {
    env: env.NODE_ENV,
    port: env.PORT,
    // Development has a superadmin and a secret that are public in the repository.
    host: env.API_HOST ?? (env.NODE_ENV === 'development' ? '127.0.0.1' : undefined),
    databaseUrl: env.DATABASE_URL,
    publicUrl: env.PUBLIC_URL.replace(/\/+$/, ''),
    publicOrigin: new URL(env.PUBLIC_URL).origin,
    authSecret: env.BETTER_AUTH_SECRET ?? DEVELOPMENT_SECRET,
    smtpUrl: env.SMTP_URL,
    mailFrom: env.MAIL_FROM,
    contactEmail: env.CONTACT_EMAIL,
    webDist: env.WEB_DIST,
    ipAddressHeaders: env.IP_ADDRESS_HEADER?.split(',').map((header) => header.trim().toLowerCase()),
    reminderIntervalMinutes: env.REMINDER_INTERVAL_MINUTES,
    superadmin:
      superadminEmail && superadminPassword
        ? { email: superadminEmail.toLowerCase(), password: superadminPassword, name: env.SUPERADMIN_NAME }
        : undefined,
    chat: env.OPENROUTER_API_KEY
      ? {
          apiKey: env.OPENROUTER_API_KEY,
          model: env.OPENROUTER_MODEL ?? DEFAULT_CHAT_MODEL,
          baseUrl: env.OPENROUTER_BASE_URL,
        }
      : undefined,
    calendar: {
      sourceHosts: env.CALENDAR_SOURCE_HOSTS.split(',')
        .map((host) => host.trim().toLowerCase())
        .filter((host) => host.length > 0),
      refreshMinutes: env.CALENDAR_REFRESH_MINUTES,
    },
  }
}
