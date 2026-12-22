import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDraft } from './drafts.ts'

interface Request {
  next: string
  base: string
  answer: (stored: string) => void
  fail: () => void
}

function setup() {
  const requests: Request[] = []
  const shown: [string, string][] = []
  const draft = createDraft(
    'a',
    (next: string, base: string) =>
      new Promise<string>((resolve, reject) =>
        requests.push({ next, base, answer: resolve, fail: () => reject(new Error('offline')) }),
      ),
    (value, state) => shown.push([value, state]),
  )
  return {
    draft,
    requests,
    last: () => shown.at(-1),
    sent: () => requests.map(({ next, base }) => [base, next]),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('saves the last of several changes once, and what came during a save after it', async () => {
  const { draft, requests, last, sent } = setup()
  draft.change('b')
  draft.change('c')
  expect(last()).toEqual(['c', 'saving'])
  await vi.advanceTimersByTimeAsync(500)
  draft.change('d')
  await vi.advanceTimersByTimeAsync(500)
  expect(sent()).toEqual([['a', 'c']])
  // The answer may hold changes from elsewhere, but not the newer one made here.
  requests[0]?.answer('c+')
  await vi.advanceTimersByTimeAsync(0)
  expect(last()).toEqual(['d', 'saving'])
  expect(sent()[1]).toEqual(['c', 'd'])
  requests[1]?.answer('d+')
  await vi.advanceTimersByTimeAsync(0)
  expect(last()).toEqual(['d+', 'saved'])
})

it('sends a failed change again together with the next one', async () => {
  const { draft, requests, last, sent } = setup()
  draft.change('b')
  await vi.advanceTimersByTimeAsync(500)
  requests[0]?.fail()
  await vi.advanceTimersByTimeAsync(0)
  expect(last()).toEqual(['b', 'error'])
  draft.accept('x', performance.now())
  expect(last()).toEqual(['b', 'error'])
  draft.change('c')
  await vi.advanceTimersByTimeAsync(500)
  expect(sent()[1]).toEqual(['a', 'c'])
})

it('does not wait for a running save when the page is closed', async () => {
  const { draft, sent } = setup()
  draft.change('b')
  await vi.advanceTimersByTimeAsync(500)
  draft.change('c')
  void draft.flush()
  expect(sent()).toEqual([
    ['a', 'b'],
    ['b', 'c'],
  ])
})

it('takes over what the server has unless a save finished after it was asked', async () => {
  const { draft, requests, last } = setup()
  draft.accept('x', performance.now())
  expect(last()).toEqual(['x', 'idle'])
  const asked = performance.now()
  draft.change('y')
  await vi.advanceTimersByTimeAsync(500)
  requests[0]?.answer('y')
  await vi.advanceTimersByTimeAsync(0)
  draft.accept('old', asked)
  expect(last()).toEqual(['y', 'saved'])
})
