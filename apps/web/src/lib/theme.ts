import { useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark'

/** Also read by public/theme.js, which applies the theme before the app loads. */
export const THEME_STORAGE_KEY = 'study-plan:theme'

const listeners = new Set<() => void>()

const systemQuery = (): MediaQueryList | null =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null

/** The choice while the browser blocks storage; lasts until the page is reloaded. */
let unsavedChoice: ThemeChoice | null = null

function savedTheme(): Theme | null {
  try {
    const value = unsavedChoice ?? window.localStorage.getItem(THEME_STORAGE_KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}

/** The explicit choice, otherwise the system setting. */
export const currentTheme = (): Theme => savedTheme() ?? (systemQuery()?.matches ? 'dark' : 'light')

export function applyTheme(theme: Theme = currentTheme()): void {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme
}

export const THEME_CHOICES = ['light', 'dark', 'system'] as const
export type ThemeChoice = (typeof THEME_CHOICES)[number]

/** What the student picked; 'system' while there is no explicit choice. */
export const themeChoice = (): ThemeChoice => savedTheme() ?? 'system'

/** 'system' forgets the explicit choice, so the system setting decides again. */
export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY)
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice)
    unsavedChoice = null
  } catch {
    unsavedChoice = choice
  }
  applyTheme()
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const query = systemQuery()
  // The system setting only matters while there is no explicit choice.
  const onSystemChange = () => {
    if (savedTheme()) return
    applyTheme()
    listener()
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return
    unsavedChoice = null
    applyTheme()
    listener()
  }
  query?.addEventListener('change', onSystemChange)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    query?.removeEventListener('change', onSystemChange)
    window.removeEventListener('storage', onStorage)
  }
}

export const useTheme = (): Theme => useSyncExternalStore(subscribe, currentTheme, () => 'light')

export const useThemeChoice = (): ThemeChoice => useSyncExternalStore(subscribe, themeChoice, () => 'system')
