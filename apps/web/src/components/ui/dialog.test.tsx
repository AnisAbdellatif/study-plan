import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmDialog, Dialog } from './dialog.tsx'

const { default: i18n } = await import('../../i18n/index.ts')
await i18n.changeLanguage('de')

const watchers: FakeCloseWatcher[] = []

class FakeCloseWatcher {
  onclose: (() => void) | null = null
  constructor() {
    watchers.push(this)
  }
  destroy() {
    watchers.splice(watchers.indexOf(this), 1)
  }
}

/** What the browser does on Android's Back: the newest watcher closes and is used up. */
const goBack = () => watchers.pop()?.onclose?.()

function stubBrowser({ coarse }: { coarse: boolean }) {
  vi.stubGlobal('CloseWatcher', FakeCloseWatcher)
  vi.stubGlobal('matchMedia', () => ({ matches: coarse, addEventListener() {}, removeEventListener() {} }))
}

afterEach(() => {
  watchers.length = 0
  vi.unstubAllGlobals()
})

const form = (props: Partial<Parameters<typeof Dialog>[0]> = {}) => (
  <Dialog open onOpenChange={() => {}} title="Note" {...props}>
    <input aria-label="Name" />
  </Dialog>
)

describe('Dialog', () => {
  it('has a close button and still starts at the first field', async () => {
    const onOpenChange = vi.fn()
    render(form({ onOpenChange }))
    await vi.waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }))
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('keeps a form open when the user taps beside it, but not on Escape', async () => {
    const onOpenChange = vi.fn()
    const { rerender } = render(form({ onOpenChange, disablePointerDismissal: true }))
    await screen.findByRole('dialog')
    await userEvent.click(document.body)
    expect(onOpenChange).not.toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)

    rerender(form({ onOpenChange }))
    await userEvent.click(document.body)
    expect(onOpenChange).toHaveBeenCalledTimes(2)
  })

  it('offers no way to dismiss a dialog that has to be answered', () => {
    stubBrowser({ coarse: true })
    render(form({ onOpenChange: undefined }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Schließen' })).not.toBeInTheDocument()
    expect(watchers).toHaveLength(0)
  })

  it('closes only the topmost dialog with Back on a touch device, every time', () => {
    stubBrowser({ coarse: true })
    const closeForm = vi.fn()
    const closeConfirm = vi.fn()
    const both = (confirming: boolean) => (
      <>
        {form({ onOpenChange: closeForm })}
        <ConfirmDialog
          open={confirming}
          onOpenChange={closeConfirm}
          title="Löschen?"
          description=""
          confirmLabel="Löschen"
          onConfirm={() => {}}
        />
      </>
    )
    const { rerender, unmount } = render(both(false))
    rerender(both(true))
    goBack()
    expect(closeConfirm).toHaveBeenCalledExactlyOnceWith(false)
    expect(closeForm).not.toHaveBeenCalled()

    rerender(both(false))
    goBack()
    // The owner did not close it, so Back must work again.
    goBack()
    expect(closeForm).toHaveBeenCalledTimes(2)
    unmount()
    expect(watchers).toHaveLength(0)
  })

  it('leaves Back alone without a touch screen', () => {
    stubBrowser({ coarse: false })
    render(form())
    expect(watchers).toHaveLength(0)
  })
})
