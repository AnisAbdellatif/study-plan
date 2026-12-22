import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n/index.ts'
import { createAppRouter } from '../router.tsx'
import { createGuestStore, GuestStoreContext } from '../store/guest-store.ts'
import { currentTheme, setTheme, THEME_STORAGE_KEY, themeChoice } from './theme.ts'

function renderStart() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/start'] }))
  render(
    <GuestStoreContext.Provider value={createGuestStore(window.localStorage)}>
      <RouterProvider router={router} />
    </GuestStoreContext.Provider>,
  )
  return userEvent.setup()
}

afterEach(() => {
  document.documentElement.classList.remove('dark')
  document.documentElement.style.colorScheme = ''
  vi.unstubAllGlobals()
})

async function pick(user: ReturnType<typeof userEvent.setup>, trigger: string, option: string) {
  await user.click(await screen.findByRole('button', { name: trigger }))
  await user.click(await screen.findByRole('menuitemradio', { name: option }))
}

describe('theme toggle', () => {
  it('offers light, dark and system next to the language dropdown and remembers the choice', async () => {
    const user = renderStart()
    expect(document.documentElement).not.toHaveClass('dark')

    await pick(user, 'Design', 'Dunkel')
    expect(document.documentElement).toHaveClass('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')

    await pick(user, 'Design', 'Hell')
    expect(document.documentElement).not.toHaveClass('dark')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
  })

  it('returns to the system setting', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light')
    const user = renderStart()
    await pick(user, 'Design', 'System')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(document.documentElement).toHaveClass('dark')
  })

  it('keeps the choice until the reload when the browser blocks storage', async () => {
    let systemChanged = () => {}
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: (_: string, listener: () => void) => {
        systemChanged = listener
      },
      removeEventListener: () => {},
    }))
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    const user = renderStart()
    await pick(user, 'Design', 'Dunkel')
    expect(themeChoice()).toBe('dark')
    systemChanged()
    expect(document.documentElement).toHaveClass('dark')

    blocked.mockRestore()
    setTheme('system')
    expect(themeChoice()).toBe('system')
    expect(currentTheme()).toBe('light')
  })

  it('is labelled in English', async () => {
    await i18n.changeLanguage('en')
    renderStart()
    expect(await screen.findByRole('button', { name: 'Theme' })).toBeInTheDocument()
  })

  it('follows the system setting until the student chooses', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    expect(currentTheme()).toBe('dark')
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light')
    expect(currentTheme()).toBe('light')
  })
})
