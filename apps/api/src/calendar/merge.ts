import { isDeepStrictEqual } from 'node:util'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function merge(stored: unknown, base: unknown, next: unknown): unknown {
  if (isDeepStrictEqual(base, next)) return stored
  if (Array.isArray(stored) && Array.isArray(base) && Array.isArray(next)) {
    const before = new Set(base)
    const after = new Set(next)
    const kept = stored.filter((item) => !before.has(item) || after.has(item))
    return [...new Set([...kept, ...next.filter((item) => !before.has(item))])]
  }
  if (isRecord(stored) && isRecord(base) && isRecord(next)) {
    // Maps, as the keys are course titles and may be any text.
    const merged = new Map(Object.entries(stored))
    const before = new Map(Object.entries(base))
    const after = new Map(Object.entries(next))
    for (const key of before.keys()) if (!after.has(key)) merged.delete(key)
    for (const [key, value] of after) {
      if (merged.has(key) && before.has(key)) merged.set(key, merge(merged.get(key), before.get(key), value))
      else if (!isDeepStrictEqual(before.get(key), value)) merged.set(key, value)
    }
    return Object.fromEntries(merged)
  }
  return next
}

/**
 * Applies to `stored` only what the student changed between `base`, the settings their page started from, and
 * `next`. Lists are sets: items are added or removed one by one. So a page left open does not undo newer changes.
 */
export const applyChange = <T>(stored: T, base: T, next: T): T => merge(stored, base, next) as T
