import { afterEach, expect, it, vi } from 'vitest'
import { planApi } from './api.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('gives up on a stalled plan request instead of waiting for ever', async () => {
  const timeout = new AbortController()
  const after = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
  vi.stubGlobal(
    'fetch',
    (_path: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      }),
  )
  const saving = planApi.update('p1', {} as Parameters<typeof planApi.update>[1], 1)
  timeout.abort(new DOMException('slow', 'TimeoutError'))
  await expect(saving).rejects.toThrow('slow')
  expect(after).toHaveBeenCalledWith(60_000)
})
