import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import i18n from './i18n/index.ts'
import { createAppRouter } from './router.tsx'
import { createGuestStore, GuestStoreContext } from './store/guest-store.ts'

vi.mock('./legal/impressum-page.tsx', () => ({
  ImpressumPage: () => {
    throw new Error('broken page')
  },
}))

function renderAt(path: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  render(
    <GuestStoreContext.Provider value={createGuestStore(window.localStorage)}>
      <RouterProvider router={router} />
    </GuestStoreContext.Provider>,
  )
  return { router, user: userEvent.setup() }
}

describe('focus after a page change', () => {
  it('moves to the heading of the new page, but not on the first load or for a new hash', async () => {
    // jsdom has no scrollIntoView, which the router calls for a hash.
    Element.prototype.scrollIntoView = vi.fn()
    const { router, user } = renderAt('/privacy')
    await screen.findByRole('heading', { level: 1, name: 'Datenschutzerklärung' })
    expect(document.body).toHaveFocus()

    await act(() => router.navigate({ to: '/privacy', hash: 'website' }))
    expect(document.body).toHaveFocus()

    await user.click(screen.getByRole('link', { name: 'Kontakt' }))
    const heading = await screen.findByRole('heading', { level: 1, name: 'Kontakt' })
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('waits for a page whose messages are still loading', async () => {
    const { user } = renderAt('/privacy')
    await screen.findByRole('heading', { level: 1, name: 'Datenschutzerklärung' })
    i18n.removeResourceBundle('de', 'contact')
    delete i18n.services.backendConnector.state['de|contact']

    await user.click(screen.getByRole('link', { name: 'Kontakt' }))
    const heading = await screen.findByRole('heading', { level: 1, name: 'Kontakt' })
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('stays where it is when only the search changes', async () => {
    const { router } = renderAt('/start')
    const tab = await screen.findByRole('tab', { selected: true })
    act(() => tab.focus())
    await act(() => router.navigate({ to: '/start', search: { method: 'file' } as never }))
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveFocus()
  })
})

describe('a page that fails', () => {
  it('shows the error page instead of message keys when its messages do not load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { backendConnector } = i18n.services
    const texts = i18n.getResourceBundle('de', 'start')
    i18n.removeResourceBundle('de', 'start')
    delete backendConnector.state['de|start']
    const read = vi
      .spyOn(backendConnector.backend, 'read')
      .mockImplementation((...args: unknown[]) => (args[2] as (error: Error) => void)(new Error('offline')))
    try {
      renderAt('/start')
      expect(await screen.findByRole('alert')).toHaveTextContent('Neu laden')
    } finally {
      read.mockRestore()
      i18n.addResourceBundle('de', 'start', texts)
    }
  })

  it('uses the previous language when the messages of the chosen one do not load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { backendConnector } = i18n.services
    const texts = i18n.getResourceBundle('en', 'common')
    renderAt('/privacy')
    await screen.findByRole('heading', { level: 1, name: 'Datenschutzerklärung' })
    i18n.removeResourceBundle('en', 'common')
    delete backendConnector.state['en|common']
    const read = vi
      .spyOn(backendConnector.backend, 'read')
      .mockImplementation((...args: unknown[]) => (args[2] as (error: Error) => void)(new Error('offline')))
    try {
      await act(() => i18n.changeLanguage('en'))
      expect(await screen.findByRole('alert')).toHaveTextContent('Neu laden')
    } finally {
      read.mockRestore()
      i18n.addResourceBundle('en', 'common', texts)
      await act(() => i18n.changeLanguage('de'))
    }
  })

  it('still gives the skip link a target', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { user } = renderAt('/legal-notice')
    expect(await screen.findByRole('alert')).toHaveTextContent('Etwas ist schiefgelaufen')
    await user.click(screen.getByRole('link', { name: 'Zum Inhalt springen' }))
    expect(screen.getByRole('main')).toHaveFocus()
    expect(screen.getByRole('main')).toContainElement(screen.getByRole('alert'))
  })
})

describe('search params', () => {
  it.each([
    ['/start', 'method', 'file'],
    ['/admin', 'tab', 'accounts'],
    ['/print', 'orientation', 'landscape'],
  ])('of %s keep a known value and drop an unknown one', async (path, key, known) => {
    const searchAt = async (value: string) => {
      const history = createMemoryHistory({ initialEntries: [`${path}?${key}=${value}`] })
      const router = createAppRouter(history)
      await router.load()
      return router.state.matches.at(-1)?.search
    }
    expect(await searchAt(known)).toHaveProperty(key, known)
    expect(await searchAt('unknown')).toHaveProperty(key, undefined)
  })
})
