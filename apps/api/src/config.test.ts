import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from './config.ts'

const production = {
  NODE_ENV: 'production',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  SMTP_URL: 'smtps://mail.example.org',
  DATABASE_URL: 'pglite://memory',
  PUBLIC_URL: 'https://plan.example.org',
  IP_ADDRESS_HEADER: 'x-forwarded-for',
}

describe('loadConfig', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('treats blank settings as not set', () => {
    const names = [
      'API_HOST',
      'CALENDAR_REFRESH_MINUTES',
      'CALENDAR_SOURCE_HOSTS',
      'CONTACT_EMAIL',
      'IP_ADDRESS_HEADER',
      'OPENROUTER_API_KEY',
      'OPENROUTER_BASE_URL',
      'PORT',
      'REMINDER_INTERVAL_MINUTES',
      'SMTP_URL',
      'SUPERADMIN_EMAIL',
      'SUPERADMIN_PASSWORD',
      'WEB_DIST',
    ]
    expect(loadConfig(Object.fromEntries(names.map((name) => [name, ''])))).toEqual(loadConfig({}))
    expect(() => loadConfig({ ...production, DATABASE_URL: '' })).toThrow('DATABASE_URL')
  })

  it('starts in production without the superadmin settings, which only the first start needs', () => {
    expect(loadConfig(production).superadmin).toBeUndefined()
  })

  it('listens on this computer only in development, unless told otherwise', () => {
    expect(loadConfig({}).host).toBe('127.0.0.1')
    expect(loadConfig({ API_HOST: '0.0.0.0' }).host).toBe('0.0.0.0')
    expect(loadConfig(production).host).toBeUndefined()
  })
})
