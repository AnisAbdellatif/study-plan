import { afterEach, expect, it, vi } from 'vitest'
import { calendarApi, planApi } from './api.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  ['plan', () => planApi.update('p1', {} as Parameters<typeof planApi.update>[1], 1)],
  [
    'calendar',
    () => {
      const display = {} as Parameters<typeof calendarApi.saveDisplay>[0]
      return calendarApi.saveDisplay(display, display)
    },
  ],
])('gives up on a stalled %s save instead of waiting for ever', async (_name, save) => {
  const timeout = new AbortController()
  const after = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
  vi.stubGlobal(
    'fetch',
    (_path: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      }),
  )
  const saving = save()
  timeout.abort(new DOMException('slow', 'TimeoutError'))
  await expect(saving).rejects.toThrow('slow')
  expect(after).toHaveBeenCalledWith(60_000)
})
