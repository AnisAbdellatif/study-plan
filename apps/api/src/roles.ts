/**
 * Access levels. `user` is every student. `admin` opens the admin dashboard and manages student accounts.
 * `superadmin` is exactly one account, created from the environment on first start: it also manages admins,
 * and nobody can delete it, demote it or act on it through the dashboard.
 */
import { and, eq } from 'drizzle-orm'
import type { Auth } from './auth.ts'
import type { Database } from './db/connection.ts'
import { account, user } from './db/schema.ts'

export type Role = (typeof user.role.enumValues)[number]
export type AdminRole = Exclude<Role, 'user'>

export const isAdminRole = (role: string | undefined): role is AdminRole =>
  role === 'admin' || role === 'superadmin'

export interface PasswordAccountInput {
  email: string
  name: string
  password: string
  role: Role
  /** Left out, the account gets the column's default. */
  locale?: string
}

/**
 * Creates a verified account that signs in with e-mail and password: the same user and account rows Better Auth
 * writes at sign-up, without sending a verification e-mail. Returns the new account id.
 */
export async function createPasswordAccount(db: Database, auth: Auth, input: PasswordAccountInput) {
  const { password } = await auth.$context
  const hash = await password.hash(input.password)
  const id = crypto.randomUUID()
  // One transaction: an account without its password must never exist, least of all a privileged one.
  await db.transaction(async (tx) => {
    await tx.insert(user).values({
      id,
      email: input.email.toLowerCase(),
      name: input.name,
      emailVerified: true,
      role: input.role,
      locale: input.locale,
    })
    await tx.insert(account).values({
      id: crypto.randomUUID(),
      userId: id,
      providerId: 'credential',
      accountId: id,
      password: hash,
    })
  })
  return id
}

/**
 * The superadmin never needs e-mail verification. Marks it verified when the flag was lost, e.g. through a
 * database edit or a promotion. Pass an address to limit this to that account (sign-in); returns whether a row
 * changed.
 */
export async function verifySuperadminEmail(db: Database, email?: string): Promise<boolean> {
  const changed = await db
    .update(user)
    .set({ emailVerified: true, updatedAt: new Date() })
    .where(
      and(
        eq(user.role, 'superadmin'),
        eq(user.emailVerified, false),
        email === undefined ? undefined : eq(user.email, email.trim().toLowerCase()),
      ),
    )
    .returning({ id: user.id })
  return changed.length > 0
}

export type SuperadminOutcome = 'created' | 'promoted' | 'exists' | 'unverified' | 'missing'

/**
 * Makes sure the superadmin exists. Runs on every start but only acts once: when a superadmin already exists it
 * is left alone, so a changed password or e-mail address survives restarts and the seed is no longer needed. When
 * a verified account with the configured address exists but is not the superadmin yet, it is promoted and keeps its
 * password. An unverified one is not: anybody could have signed up with that address.
 */
export async function ensureSuperadmin(
  db: Database,
  auth: Auth,
  seed: { email: string; password: string; name: string } | undefined,
): Promise<SuperadminOutcome> {
  const email = seed?.email.toLowerCase()
  const [existing] = await db.select({ email: user.email }).from(user).where(eq(user.role, 'superadmin'))
  if (existing) {
    if (email && existing.email !== email) {
      console.warn(
        `[api] the superadmin is ${existing.email}; SUPERADMIN_EMAIL (${email}) is only used for the first start`,
      )
    }
    await verifySuperadminEmail(db)
    return 'exists'
  }
  if (!seed || !email) return 'missing'

  const [registered] = await db
    .select({ id: user.id, emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.email, email))
  if (registered && !registered.emailVerified) {
    console.error(
      '[api] no superadmin: the account with the address SUPERADMIN_EMAIL never confirmed it, so a stranger may ' +
        'have created it. Delete that account, or confirm its address and then reset its password, and restart.',
    )
    return 'unverified'
  }
  if (registered) {
    await db
      .update(user)
      .set({ role: 'superadmin', updatedAt: new Date() })
      .where(and(eq(user.id, registered.id), eq(user.emailVerified, true)))
    return 'promoted'
  }

  await createPasswordAccount(db, auth, {
    email,
    name: seed.name,
    password: seed.password,
    role: 'superadmin',
  })
  return 'created'
}
