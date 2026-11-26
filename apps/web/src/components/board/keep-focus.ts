/**
 * A card menu action can re-create or remove the card, which drops focus to the page. Call this before the change
 * and the returned function after it: focus goes to the card's menu button, else to its column's heading.
 * Does nothing unless a card menu is open (drag and drop and dialogs manage focus themselves).
 */
export function keepFocus(): () => void {
  const card = document.querySelector('[data-card]:has(button[data-popup-open])')
  if (!card) return () => {}
  const code = card.getAttribute('data-card') ?? ''
  const heading = card.closest('section')?.querySelector<HTMLElement>('h2') ?? null
  return () =>
    requestAnimationFrame(() => {
      const trigger = [...document.querySelectorAll<HTMLElement>('[data-card]')]
        .find((item) => item.dataset.card === code)
        ?.querySelector<HTMLElement>('button[aria-haspopup="menu"]')
      ;(trigger ?? (heading?.isConnected ? heading : null))?.focus()
    })
}
