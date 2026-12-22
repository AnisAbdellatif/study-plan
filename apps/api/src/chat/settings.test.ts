import { afterAll, beforeAll, expect, it } from 'vitest'
import { runCalendarSync } from '../calendar/sync.ts'
import { loadConfig } from '../config.ts'
import { type DatabaseConnection, openDatabase } from '../db/connection.ts'
import { chatUsage, user } from '../db/schema.ts'
import { createMemoryMailer } from '../mail.ts'
import { chatSettings, claimChatMessage, updateChatSettings } from './settings.ts'

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: 'pglite://memory',
  PUBLIC_URL: 'http://localhost:5173',
  BETTER_AUTH_SECRET: 'test-secret-that-is-long-enough-for-better-auth',
})
let connection: DatabaseConnection

beforeAll(async () => {
  connection = await openDatabase(config.databaseUrl)
  await connection.migrate()
})

afterAll(async () => {
  await connection.close()
})

it('saves all settings or none', async () => {
  const { db } = connection
  await updateChatSettings(db, { enabled: false, dailyLimit: 5, model: 'a/b' })
  await expect(
    updateChatSettings(db, { enabled: true, dailyLimit: undefined as never, model: 'c/d' }),
  ).rejects.toThrow()
  expect(await chatSettings(db)).toEqual({ enabled: false, dailyLimit: 5, model: 'a/b' })
})

it('deletes old counters of accounts that no longer use the chat', async () => {
  const { db } = connection
  await db.insert(user).values(['gone', 'active'].map((id) => ({ id, name: id, email: `${id}@example.org` })))
  await claimChatMessage(db, 'gone', 5, new Date('2026-10-01T10:00:00Z'))
  await claimChatMessage(db, 'active', 5, new Date('2026-10-08T10:00:00Z'))
  expect(await db.select().from(chatUsage)).toHaveLength(2)
  // Nobody has to use the chat for this: it runs with the calendar sync.
  await runCalendarSync({ db, mailer: createMemoryMailer(), config }, new Date('2026-10-09T10:00:00Z'))
  expect((await db.select().from(chatUsage)).map((row) => row.userId)).toEqual(['active'])
})
