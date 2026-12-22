import { DrizzleQueryError } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { loggableError } from './logging.ts'

describe('loggableError', () => {
  const driver = Object.assign(new Error('duplicate key'), {
    severity: 'ERROR',
    code: '23505',
    constraint_name: 'user_email_unique',
    detail: 'Key (email)=(geheim@example.org) already exists.',
  })
  const failed = new DrizzleQueryError('insert into "user" values ($1)', ['geheim@example.org'], driver)

  it('keeps the statement, code, constraint and stack of a database error, not its data', () => {
    for (const error of [failed, new Error('wrapped', { cause: failed })]) {
      const logged = String(loggableError(error))
      expect(logged).toContain('Database error 23505 user_email_unique: insert into "user" values ($1)')
      expect(logged).toMatch(/\n\s+at /)
      expect(logged).not.toContain('geheim')
    }
    expect(String(loggableError(driver))).not.toContain('geheim')
  })

  it('leaves other errors as they are', () => {
    const error = new Error('SMTP down')
    expect(loggableError(error)).toBe(error)
  })
})
