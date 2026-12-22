export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

/** Settings are saved this long after the last change, so typing a short name sends one request. */
const SAVE_DELAY_MS = 500

export interface Draft<T> {
  /** Shows a change now and saves it shortly after the last one. */
  change: (next: T) => void
  /** Saves what is still waiting or failed; resolves once nothing is on its way any more. */
  flush: () => Promise<void>
  /** Takes over what the server had `since` then, unless something newer is here. */
  accept: (stored: T, since: number) => void
}

/**
 * A setting that is edited here and saved by itself. `save` also gets the value the change started from, so the
 * server applies only the change. A failed change stays and goes out again with the next save.
 */
export function createDraft<T>(
  initial: T,
  save: (next: T, base: T) => Promise<T>,
  show: (value: T, state: SaveState) => void,
): Draft<T> {
  let value = initial
  let base = initial
  let timer: number | undefined
  /** Requests on their way: one, or two when the page is closed during a save. */
  let running = 0
  /** Changed again during a request. */
  let again = false
  let failed = false
  let savedAt = Number.NEGATIVE_INFINITY
  let settled: Promise<unknown> = Promise.resolve()

  const waiting = () => timer !== undefined || again
  const update = () =>
    show(value, waiting() || running > 0 ? 'saving' : failed ? 'error' : savedAt > 0 ? 'saved' : 'idle')

  const send = async () => {
    window.clearTimeout(timer)
    timer = undefined
    again = false
    failed = false
    running += 1
    const next = value
    const before = base
    base = next
    update()
    try {
      const stored = await save(next, before)
      savedAt = performance.now()
      if (value === next) {
        value = stored
        base = stored
      }
    } catch {
      base = before
      failed = true
    }
    running -= 1
    if (again && running === 0) await send()
    else update()
  }
  const start = () => {
    settled = Promise.all([settled, send()])
  }

  return {
    change: (next) => {
      value = next
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = undefined
        if (running > 0) again = true
        else start()
      }, SAVE_DELAY_MS)
      update()
    },
    flush: async () => {
      if (waiting() || failed) start()
      await settled
    },
    accept: (stored, since) => {
      if (waiting() || running > 0 || failed || savedAt > since) return
      value = stored
      base = stored
      update()
    },
  }
}
