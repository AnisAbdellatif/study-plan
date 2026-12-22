export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

/** Settings are saved this long after the last change, so typing a short name sends one request. */
const SAVE_DELAY_MS = 500

export interface Draft<T> {
  /** Shows a change now and saves it shortly after the last one. */
  change: (next: T) => void
  /** Saves what is still waiting or failed, after a running save; resolves once nothing is on its way any more. */
  flush: () => Promise<void>
  /** The same for a page that is being closed: does not wait for a running save. */
  flushNow: () => void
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
  /** What the server has as far as known here. A request on its way counts as saved until it fails. */
  let base = initial
  /** The sent values are numbered, so that after several failures `base` ends at the oldest one. */
  let baseNumber = 0
  let lastNumber = 0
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
    const beforeNumber = baseNumber
    lastNumber += 1
    const number = lastNumber
    base = next
    baseNumber = number
    update()
    try {
      const stored = await save(next, before)
      savedAt = performance.now()
      // Next to another request the answer may lack that one's change, so it is not taken over.
      if (value === next && baseNumber === number && running === 1) {
        value = stored
        base = stored
      }
    } catch {
      if (beforeNumber < baseNumber) {
        base = before
        baseNumber = beforeNumber
      }
      failed = true
    }
    running -= 1
    if (again && running === 0) await send()
    else update()
  }
  const start = () => {
    settled = Promise.all([settled, send()])
  }
  const startAfterRunning = () => {
    window.clearTimeout(timer)
    timer = undefined
    if (running > 0) again = true
    else start()
  }

  return {
    change: (next) => {
      value = next
      window.clearTimeout(timer)
      timer = window.setTimeout(startAfterRunning, SAVE_DELAY_MS)
      update()
    },
    flush: async () => {
      if (waiting() || failed) startAfterRunning()
      await settled
    },
    flushNow: () => {
      if (waiting() || failed) start()
    },
    accept: (stored, since) => {
      if (waiting() || running > 0 || failed || savedAt > since) return
      value = stored
      base = stored
      update()
    },
  }
}
