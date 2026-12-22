import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DatabaseConnection, openDatabase } from './connection.ts'
import { plan, planShare, user } from './schema.ts'

const serverUrl = process.env.TEST_DATABASE_URL

/** A database of its own, because the test takes a migration back. */
async function withDatabase(run: (connection: DatabaseConnection) => Promise<void>) {
  if (!serverUrl) {
    const connection = await openDatabase('pglite://memory')
    await run(connection).finally(() => connection.close())
    return
  }
  const server = await openDatabase(serverUrl)
  const name = `migration_${randomUUID().replaceAll('-', '')}`
  await server.db.execute(sql`create database ${sql.identifier(name)}`)
  const url = new URL(serverUrl)
  url.pathname = `/${name}`
  const connection = await openDatabase(url.href)
  try {
    await run(connection)
  } finally {
    await connection.close()
    await server.db.execute(sql`drop database ${sql.identifier(name)}`)
    await server.close()
  }
}

describe('migrations', () => {
  it('keep only the newest of several active share links of a plan', async () => {
    await withDatabase(async ({ db, migrate }) => {
      await migrate()
      // Back to the state before 0018_share_and_sync_indexes.
      await db.execute(sql`drop index plan_share_active_idx`)
      await db.execute(
        sql`delete from drizzle.__drizzle_migrations where created_at >= (select created_at from drizzle.__drizzle_migrations order by created_at offset 18 limit 1)`,
      )
      await db.insert(user).values({ id: 'u', name: 'U', email: 'u@example.org' })
      const [doubled, single] = await db
        .insert(plan)
        .values([1, 2].map(() => ({ userId: 'u', name: 'P', document: {} as never })))
        .returning({ id: plan.id })
      const at = (day: number) => new Date(Date.UTC(2026, 0, day))
      const planId = doubled?.id ?? ''
      await db.insert(planShare).values([
        { planId, tokenHash: 'older', createdAt: at(1) },
        { planId, tokenHash: 'newest', createdAt: at(3) },
        { planId, tokenHash: 'old', createdAt: at(2) },
        { planId, tokenHash: 'revoked', createdAt: at(4), revokedAt: at(4) },
        { planId: single?.id ?? '', tokenHash: 'only', createdAt: at(1) },
      ])

      await migrate()
      const active = await db
        .select({ tokenHash: planShare.tokenHash })
        .from(planShare)
        .where(sql`revoked_at is null`)
        .orderBy(planShare.tokenHash)
      expect(active.map((row) => row.tokenHash)).toEqual(['newest', 'only'])
      const [revoked] = await db.select().from(planShare).where(eq(planShare.tokenHash, 'revoked'))
      expect(revoked?.revokedAt).toEqual(at(4))
      await expect(db.insert(planShare).values({ planId, tokenHash: 'second' })).rejects.toThrow()
    })
  })
})
