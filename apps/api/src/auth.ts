import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api'
import { eq } from 'drizzle-orm'
import type { Context } from 'hono'
import type { Config } from './config.ts'
import type { Database } from './db/connection.ts'
import { account, rateLimit, session, user, verification } from './db/schema.ts'
import { loggableError } from './logging.ts'
import { type Mailer, mailLocale, passwordResetMail, verificationMail } from './mail.ts'
import { hashPassword, verifyPassword } from './password.ts'
import { verifySuperadminEmail } from './roles.ts'

const HOUR = 60 * 60
const DAY = 24 * HOUR

/** Carries the visitor's address from app.ts, which overwrites whatever a client sent in it. */
export const CLIENT_IP_HEADER = 'x-study-plan-client-ip'

export interface AuthDependencies {
  config: Config
  db: Database
  mailer: Mailer
}

export function createAuth({ config, db, mailer }: AuthDependencies) {
  return betterAuth({
    appName: 'Study Plan',
    baseURL: config.publicUrl,
    basePath: '/api/auth',
    secret: config.authSecret,
    trustedOrigins: [config.publicOrigin],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user, session, account, verification, rateLimit },
    }),
    hooks: {
      // The superadmin never needs e-mail verification: before its sign-in is checked, its address counts as
      // verified. Everyone else still has to confirm theirs (requireEmailVerification below).
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-in/email') return
        const email: unknown = ctx.body?.email
        if (typeof email === 'string') await verifySuperadminEmail(db, email)
      }),
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: HOUR,
      password: { hash: hashPassword, verify: verifyPassword },
      sendResetPassword: async ({ user: recipient, url }) => {
        await mailer.send(passwordResetMail(recipient.email, url, mailLocale(recipient)))
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      // No session from the link: a forged link would sign the victim into the sender's account, and an address
      // pre-registered by someone else stays locked until its owner resets the password.
      autoSignInAfterVerification: false,
      expiresIn: HOUR,
      sendVerificationEmail: async ({ user: recipient, url }) => {
        await mailer.send(verificationMail(recipient.email, url, mailLocale(recipient)))
      },
    },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (recipient) => {
          const [row] = await db.select({ role: user.role }).from(user).where(eq(user.id, recipient.id))
          if (row?.role === 'superadmin') {
            throw APIError.from('FORBIDDEN', {
              code: 'SUPERADMIN_NOT_DELETABLE',
              message: 'The superadmin account cannot be deleted',
            })
          }
        },
      },
      additionalFields: {
        /** The web app sends its UI language at sign-up and when the student switches; e-mails use it. */
        locale: {
          type: 'string',
          required: false,
          defaultValue: 'de',
          input: true,
          transform: { input: (value) => (value === 'en' ? 'en' : 'de') },
        },
        /** Readable in the session so the web app can adapt; only the admin routes change it, see roles.ts. */
        role: { type: 'string', required: false, defaultValue: 'user', input: false },
      },
    },
    session: {
      // Sessions last 30 days and are extended at most once a day while in use.
      expiresIn: 30 * DAY,
      updateAge: DAY,
      // Deleting the account needs a sign-in within the last 10 minutes or the password.
      freshAge: 10 * 60,
      // Saves a session lookup per request; a revoked session stays usable for up to 5 minutes, except on
      // the admin routes, which read session and role from the database (routes/admin.ts).
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    rateLimit: {
      enabled: config.env !== 'test',
      // Stored in the database so restarts do not reset the counters.
      storage: 'database',
      window: 60,
      max: 60,
    },
    advanced: {
      useSecureCookies: config.publicUrl.startsWith('https://'),
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    logger: {
      log: (level, message, ...args) =>
        console[level === 'debug' ? 'log' : level](`[auth] ${message}`, ...args.map(loggableError)),
    },
    onAPIError: {
      // Replaces Better Auth's own logging, which prints the message of a database error with its parameters.
      onError: (error) => {
        if (isAPIError(error) && error.status !== 'INTERNAL_SERVER_ERROR') return
        console.error('[auth] request failed', loggableError(error))
      },
    },
  })
}

export type Auth = ReturnType<typeof createAuth>

/** Passes on the session cookies Better Auth renewed or cleared while reading the session. */
export function forwardCookies(c: Context, headers: Headers): void {
  for (const cookie of headers.getSetCookie()) c.header('Set-Cookie', cookie, { append: true })
}
