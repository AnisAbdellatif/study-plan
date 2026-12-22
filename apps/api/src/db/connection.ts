import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js'
import { migrate as migratePostgres } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import * as schema from './schema.ts'

export type Schema = typeof schema

/** The common Drizzle interface of both drivers. Application code only uses this. */
export type Database = PgDatabase<PgQueryResultHKT, Schema>

export interface DatabaseConnection {
  db: Database
  migrate(): Promise<void>
  close(): Promise<void>
}

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url))

/**
 * Opens PostgreSQL (postgres://…) or an embedded PGlite database (pglite://<directory> or pglite://memory).
 * PGlite runs real Postgres compiled to WebAssembly, so development and tests need no database server.
 */
export async function openDatabase(url: string): Promise<DatabaseConnection> {
  if (url.startsWith('pglite://')) {
    const location = url.slice('pglite://'.length)
    // Loaded on demand: production runs on PostgreSQL and never needs the WebAssembly build.
    const { PGlite } = await import('@electric-sql/pglite')
    const { drizzle } = await import('drizzle-orm/pglite')
    const { migrate } = await import('drizzle-orm/pglite/migrator')
    if (location !== 'memory') mkdirSync(location, { recursive: true })
    const client = location === 'memory' ? new PGlite() : new PGlite(location)
    await client.waitReady
    const db = drizzle({ client, schema })
    return {
      db: db as unknown as Database,
      migrate: () => migrate(db, { migrationsFolder }),
      close: () => client.close(),
    }
  }

  const sql = postgres(url, { max: 10 })
  const db = drizzlePostgres({ client: sql, schema })
  return {
    db: db as unknown as Database,
    migrate: () => migratePostgres(db, { migrationsFolder }),
    close: () => sql.end({ timeout: 5 }),
  }
}
