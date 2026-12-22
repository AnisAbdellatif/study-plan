import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '../i18n/index.ts'
import { createAppRouter } from '../router.tsx'
import { createGuestStore, GuestStoreContext } from '../store/guest-store.ts'

function renderAt(path: string) {
  render(
    <GuestStoreContext.Provider value={createGuestStore(window.localStorage)}>
      <RouterProvider router={createAppRouter(createMemoryHistory({ initialEntries: [path] }))} />
    </GuestStoreContext.Provider>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('de')
})

describe('legal pages', () => {
  it('shows the brand and a clear way back to the homepage', async () => {
    renderAt('/privacy')
    expect(await screen.findByRole('heading', { level: 1, name: 'Datenschutzerklärung' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Zur Startseite' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: 'Study Plan' })).toHaveAttribute('href', '/')
    expect(screen.getByText('Stand: Dezember 2026')).toBeInTheDocument()
  })

  it('links every privacy section from the table of contents', async () => {
    renderAt('/privacy')
    const contents = await screen.findByRole('navigation', { name: 'Inhalt' })
    const link = within(contents).getByRole('link', { name: '3. Aufruf der Website' })
    expect(link).toHaveAttribute('href', '#website')
    expect(within(contents).getAllByRole('link')).toHaveLength(14)
    expect(within(contents).getByRole('link', { name: '9. Kontaktformular' })).toHaveAttribute(
      'href',
      '#contact',
    )
    expect(within(contents).getByRole('link', { name: '10. Studienassistent' })).toHaveAttribute(
      'href',
      '#assistant',
    )
    expect(within(contents).getByRole('link', { name: '7. Stundenplan-Kalender' })).toHaveAttribute(
      'href',
      '#calendar',
    )
    expect(screen.getByRole('region', { name: '3. Aufruf der Website' })).toHaveAttribute('id', 'website')
  })

  it('describes the access log of the web server and its limit', async () => {
    renderAt('/privacy')
    expect(await screen.findByText(/protokolliert jede Anfrage mit deiner IP-Adresse/)).toHaveTextContent(
      'nicht zeitlich, sondern nur in der Größe begrenzt',
    )
    expect(screen.queryByText(/keine Zugriffsprotokolle/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Speicherdauer der Server-Logs/)).not.toBeInTheDocument()
  })

  it.each(['de', 'en'])(
    'names the menu entry that deletes a plan as the board does (%s)',
    async (language) => {
      await i18n.changeLanguage(language)
      renderAt('/privacy')
      const entry = i18n.t('board:header.deletePlan')
      expect(await screen.findByText(new RegExp(`[„“]${entry}[“”]`))).toBeInTheDocument()
    },
  )

  it('moves focus to the German heading when the translation is left', async () => {
    await i18n.changeLanguage('en')
    renderAt('/privacy')
    const button = await screen.findByRole('button', { name: 'Show German version' })
    expect(button).not.toHaveAttribute('lang')
    await userEvent.click(button)
    expect(await screen.findByRole('heading', { level: 1, name: 'Datenschutzerklärung' })).toHaveFocus()
  })

  it('gives the legal notice the same header without a table of contents', async () => {
    renderAt('/legal-notice')
    expect(await screen.findByRole('heading', { level: 1, name: 'Impressum' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Zur Startseite' })).toHaveAttribute('href', '/')
    expect(screen.queryByRole('navigation', { name: 'Inhalt' })).not.toBeInTheDocument()
  })
})
