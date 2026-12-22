import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import example from '../../../../../packages/shared/examples/informatik-bsc-example.json'
import { emptyDraft, loadDraft, toInput, useProgrammeExtraction } from './draft.ts'

const KEY = 'test-draft'
const render = () =>
  renderHook(() => useProgrammeExtraction({ draftKey: KEY, initialDraft: () => emptyDraft }))

beforeEach(() => {
  vi.useFakeTimers()
  window.sessionStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('saves quick changes once, and at the latest when the page is left', () => {
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const { result, unmount } = render()
  for (const answer of ['a', 'ab', 'abc']) act(() => result.current.setAnswer(answer))
  expect(write).not.toHaveBeenCalled()
  act(() => vi.advanceTimersByTime(500))
  expect(write).toHaveBeenCalledTimes(1)
  expect(loadDraft(KEY)?.answer).toBe('abc')

  act(() => result.current.setAnswer('abcd'))
  window.dispatchEvent(new Event('pagehide'))
  expect(loadDraft(KEY)?.answer).toBe('abcd')

  act(() => result.current.setAnswer('abcde'))
  unmount()
  expect(loadDraft(KEY)?.answer).toBe('abcde')
})

it('does not bring back a used draft', () => {
  const { result, unmount } = render()
  act(() => result.current.setAnswer('fertig'))
  act(() => result.current.finish())
  unmount()
  vi.advanceTimersByTime(500)
  expect(loadDraft(KEY)).toBeNull()
})

it('asks for a new check once the programme details change', () => {
  const { result } = render()
  act(() => result.current.generate(toInput('Uni A', 'Informatik', 'bsc', '')))
  act(() => result.current.setAnswer(JSON.stringify(example)))
  act(() => result.current.check())
  expect(result.current.result?.success).toBe(true)
  act(() => result.current.update({ programmeName: 'Physik' }))
  expect(result.current.result).toBeNull()

  act(() => result.current.check())
  act(() => result.current.generate(toInput('Uni A', 'Physik', 'bsc', '')))
  expect(result.current.result).toBeNull()
})
