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
    shown,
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
  draft.flushNow()
  expect(sent()).toEqual([
    ['a', 'b'],
    ['b', 'c'],
  ])
})

/** 'a' is saved, 'b' is on its way and 'c' waits: two changes, of which either request can fail. */
async function duringSave() {
  const setupResult = setup()
  setupResult.draft.change('b')
  await vi.advanceTimersByTimeAsync(500)
  setupResult.draft.change('c')
  return setupResult
}
const settle = () => vi.advanceTimersByTimeAsync(0)

it('waits for a running save on a flush and sends its change again when it failed', async () => {
  const { draft, requests, last, sent } = await duringSave()
  const flushed = vi.fn()
  void draft.flush().then(flushed)
  await vi.advanceTimersByTimeAsync(1000)
  expect(sent()).toEqual([['a', 'b']])

  requests[0]?.fail()
  await settle()
  expect(sent()[1]).toEqual(['a', 'c'])
  expect(last()).toEqual(['c', 'saving'])
  expect(flushed).not.toHaveBeenCalled()
  requests[1]?.answer('c')
  await settle()
  expect(flushed).toHaveBeenCalled()
  expect(last()).toEqual(['c', 'saved'])
  expect(sent()).toHaveLength(2)
})

it('keeps both changes when the running save and the one after it fail', async () => {
  const { draft, requests, last, sent, shown } = await duringSave()
  const flushed = vi.fn()
  void draft.flush().then(flushed)
  requests[0]?.fail()
  await settle()
  requests[1]?.fail()
  await settle()
  expect(flushed).toHaveBeenCalled()
  expect(last()).toEqual(['c', 'error'])
  void draft.flush()
  expect(sent()).toEqual([
    ['a', 'b'],
    ['a', 'c'],
    ['a', 'c'],
  ])
  expect(shown.some(([, state]) => state === 'saved')).toBe(false)
})

it.each([
  { name: 'the first fails, then the second is saved', first: 0, saved: 1 },
  { name: 'the second is saved, then the first fails', first: 1, saved: 1 },
  { name: 'the first fails, then the second', first: 0, saved: null },
  { name: 'the second fails, then the first', first: 1, saved: null },
])('sends everything again after two saves side by side: $name', async ({ first, saved }) => {
  const { draft, requests, last, sent, shown } = await duringSave()
  draft.flushNow()
  for (const index of [first, 1 - first]) {
    // The server never got the change from a to b, so its answer lacks it.
    if (index === saved) requests[index]?.answer('c without b')
    else requests[index]?.fail()
    await settle()
  }
  expect(last()).toEqual(['c', 'error'])
  expect(shown.some(([, state]) => state === 'saved')).toBe(false)
  void draft.flush()
  expect(sent()).toHaveLength(3)
  expect(sent()[2]).toEqual(['a', 'c'])
  requests[2]?.answer('c')
  await settle()
  expect(last()).toEqual(['c', 'saved'])
})

it('sends a failed change again only after the save that still runs beside it', async () => {
  const { draft, requests, last, sent } = await duringSave()
  draft.flushNow()
  requests[0]?.fail()
  await settle()
  expect(last()).toEqual(['c', 'saving'])
  const flushed = vi.fn()
  void draft.flush().then(flushed)
  expect(sent()).toHaveLength(2)
  requests[1]?.answer('c without b')
  await settle()
  expect(sent()[2]).toEqual(['a', 'c'])
  expect(flushed).not.toHaveBeenCalled()
  requests[2]?.answer('c')
  await settle()
  expect(flushed).toHaveBeenCalled()
  expect(last()).toEqual(['c', 'saved'])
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
