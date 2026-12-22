import { describe, expect, it } from 'vitest'
import { LOCALE_STORAGE_KEY } from './config.ts'
import i18n, { adoptLanguage } from './index.ts'
import { namespacesFor } from './resources.ts'

describe('language taken from the account', () => {
  it('is shown but not remembered as a choice made in this browser', async () => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY)
    await adoptLanguage('en')
    expect(i18n.resolvedLanguage).toBe('en')
    expect(document.documentElement).toHaveAttribute('lang', 'en')
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull()

    await i18n.changeLanguage('de')
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('de')
  })
})

describe('messages loaded before the first render', () => {
  it('are those of the page that opens', () => {
    expect(namespacesFor('/', false)).toEqual(['common', 'auth', 'board', 'landing', 'start'])
    // The issue texts are made outside components, so nothing else would wait for them.
    expect(namespacesFor('/', true)).toContain('issues')
    expect(namespacesFor('/', true)).not.toContain('landing')
    expect(namespacesFor('/print', true)).toContain('print')
    expect(namespacesFor('/shared/abc', false)).toContain('sharedPlan')
    expect(namespacesFor('/constructor', false)).toEqual(['common', 'auth', 'board'])
  })
})
