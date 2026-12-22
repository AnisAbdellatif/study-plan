import { deriveGradeKey, PBKDF2_ITERATIONS } from './grade-crypto.ts'

export interface GradeKeys {
  current: CryptoKey
  /** The key before the last sign-in, for grades encrypted before a password reset. */
  previous?: CryptoKey
}

/** Where a device keeps the grade keys of its accounts. */
export interface GradeKeyStore {
  get(userId: string): Promise<GradeKeys | null>
  set(userId: string, keys: GradeKeys): Promise<void>
  remove(userId: string): Promise<void>
  /** Removes the keys of every account. */
  clear(): Promise<void>
}

export function memoryKeyStore(): GradeKeyStore {
  const keys = new Map<string, GradeKeys>()
  return {
    get: async (userId) => keys.get(userId) ?? null,
    set: async (userId, value) => {
      keys.set(userId, value)
    },
    remove: async (userId) => {
      keys.delete(userId)
    },
    clear: async () => {
      keys.clear()
    },
  }
}

const DATABASE = 'study-plan-keys'
const STORE = 'grade-keys'

/**
 * IndexedDB, which stores the non-extractable CryptoKey objects themselves, so the raw key never exists as data.
 * Without IndexedDB (private windows in some browsers) keys last until the page is closed.
 */
export function browserKeyStore(): GradeKeyStore {
  const fallback = memoryKeyStore()
  if (typeof indexedDB === 'undefined') return fallback

  let opening: Promise<IDBDatabase> | null = null
  const database = (): Promise<IDBDatabase> => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(DATABASE, 1)
        request.onupgradeneeded = () => {
          request.result.createObjectStore(STORE)
        }
        request.onsuccess = () => {
          const db = request.result
          // The next call opens a new connection instead of using a closed one.
          db.onclose = () => {
            opening = null
          }
          db.onversionchange = () => {
            db.close()
            opening = null
          }
          resolve(db)
        }
        request.onerror = () => {
          opening = null
          reject(request.error)
        }
      })
    }
    return opening
  }
  const begin = async (mode: IDBTransactionMode): Promise<IDBTransaction> => {
    const db = await database()
    try {
      return db.transaction(STORE, mode)
    } catch {
      // The browser closed the connection without an event.
      opening = null
      return (await database()).transaction(STORE, mode)
    }
  }
  const run = async <T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const transaction = await begin(mode)
    return new Promise((resolve, reject) => {
      const request = action(transaction.objectStore(STORE))
      // A write only counts once the transaction is complete; it can still be aborted after the request succeeded.
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
    })
  }

  return {
    async get(userId) {
      // Memory only holds keys that could not be stored, so they are newer than a stored one.
      const unstored = await fallback.get(userId)
      if (unstored) return unstored
      try {
        return ((await run('readonly', (store) => store.get(userId))) as GradeKeys | undefined) ?? null
      } catch {
        return null
      }
    },
    async set(userId, keys) {
      try {
        await run('readwrite', (store) => store.put(keys, userId))
        await fallback.remove(userId)
      } catch {
        await fallback.set(userId, keys)
      }
    },
    async remove(userId) {
      await fallback.remove(userId)
      await run('readwrite', (store) => store.delete(userId))
    },
    async clear() {
      await fallback.clear()
      // Deleting the database, unlike opening it, leaves nothing behind for visitors who never had a key.
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(DATABASE)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
      })
    },
  }
}

/** The grade keys of this device, including derivations still running right after a sign-in. */
export class GradeKeyring {
  readonly #store: GradeKeyStore
  readonly #iterations: number
  readonly #pending = new Map<string, Promise<void>>()
  /** How often an account was forgotten, so a derivation started before that no longer stores its key. */
  readonly #forgotten = new Map<string, number>()

  constructor(store: GradeKeyStore, options: { iterations?: number } = {}) {
    this.#store = store
    this.#iterations = options.iterations ?? PBKDF2_ITERATIONS
  }

  /**
   * After signing in or up: derives the key from the password and keeps it on this device. The key used so far
   * stays as the previous one, for grades encrypted before a password reset.
   */
  remember(password: string, userId: string): Promise<void> {
    return this.#derive(password, userId, (current, existing) =>
      existing ? { current, previous: existing.current } : { current },
    )
  }

  /** A password from before a reset, to read grades encrypted with it. The current key stays. */
  rememberPrevious(password: string, userId: string): Promise<void> {
    return this.#derive(password, userId, (previous, existing) =>
      existing ? { current: existing.current, previous } : { current: previous },
    )
  }

  /** The keys for an account; waits for a derivation that is still running. */
  async keys(userId: string): Promise<GradeKeys | null> {
    await this.#pending.get(userId)?.catch(() => undefined)
    return this.#store.get(userId)
  }

  /** On sign-out and account deletion: this device can no longer read the grades. Rejects if the key stays. */
  forget(userId: string): Promise<void> {
    this.#cancel(userId)
    return this.#store.remove(userId)
  }

  /** While nobody is signed in, no key may be left, whichever account it belongs to. */
  forgetAll(): Promise<void> {
    for (const userId of this.#pending.keys()) this.#cancel(userId)
    return this.#store.clear()
  }

  #cancel(userId: string): void {
    this.#pending.delete(userId)
    this.#forgotten.set(userId, (this.#forgotten.get(userId) ?? 0) + 1)
  }

  #derive(
    password: string,
    userId: string,
    merge: (derived: CryptoKey, existing: GradeKeys | null) => GradeKeys,
  ): Promise<void> {
    const forgotten = this.#forgotten.get(userId)
    const task = (async () => {
      const derived = await deriveGradeKey(password, userId, this.#iterations)
      const existing = await this.#store.get(userId)
      if (this.#forgotten.get(userId) !== forgotten) return
      await this.#store.set(userId, merge(derived, existing))
    })()
    this.#pending.set(userId, task)
    task
      .finally(() => {
        if (this.#pending.get(userId) === task) this.#pending.delete(userId)
      })
      .catch(() => undefined)
    return task
  }
}
