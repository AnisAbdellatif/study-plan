import { afterEach, describe, expect, it, vi } from 'vitest'
import { browserKeyStore, GradeKeyring, type GradeKeys, memoryKeyStore } from './grade-keys.ts'

const keys = (name: string) => ({ current: name }) as unknown as GradeKeys

/** Just enough IndexedDB to make opening, connections and transactions fail on demand. */
function fakeIndexedDb() {
  const data = new Map<string, unknown>()
  const fail = { open: false, commit: false }
  const connections: { closed: boolean }[] = []
  const later = (run: () => void) => void setTimeout(run, 0)
  const request = (result: unknown) => ({ result, error: null as Error | null })
  const open = () => {
    const connection = {
      closed: false,
      transaction() {
        if (connection.closed) throw new DOMException('closed', 'InvalidStateError')
        let apply = () => {}
        const transaction = {
          error: new Error('aborted'),
          oncomplete: () => {},
          onabort: () => {},
          objectStore: () => ({
            get: (id: string) => request(data.get(id)),
            put: (value: unknown, id: string) => {
              apply = () => void data.set(id, value)
              return request(id)
            },
            delete: (id: string) => {
              apply = () => void data.delete(id)
              return request(undefined)
            },
          }),
        }
        later(() => {
          if (fail.commit) return transaction.onabort()
          apply()
          transaction.oncomplete()
        })
        return transaction
      },
    }
    connections.push(connection)
    const opening = { ...request(connection), onsuccess: () => {}, onerror: () => {} }
    const failing = fail.open
    later(() => (failing ? opening.onerror() : opening.onsuccess()))
    return opening
  }
  const deleteDatabase = () => {
    const deleting = { ...request(undefined), onsuccess: () => {}, onerror: () => {} }
    later(() => {
      data.clear()
      deleting.onsuccess()
    })
    return deleting
  }
  vi.stubGlobal('indexedDB', { open, deleteDatabase })
  return { data, fail, connections }
}

afterEach(() => vi.unstubAllGlobals())

describe('browser key store', () => {
  it('uses IndexedDB again after opening failed or the browser closed the connection', async () => {
    const { data, fail, connections } = fakeIndexedDb()
    const store = browserKeyStore()
    fail.open = true
    expect(await store.get('u1')).toBeNull()
    fail.open = false
    await store.set('u1', keys('first'))
    expect(data.get('u1')).toEqual(keys('first'))

    for (const connection of connections) connection.closed = true
    await store.remove('u1')
    expect(data.has('u1')).toBe(false)
  })

  it('prefers a key it could not store over the older stored one and reports a failed removal', async () => {
    const { fail } = fakeIndexedDb()
    const store = browserKeyStore()
    await store.set('u1', keys('old'))
    fail.commit = true
    await store.set('u1', keys('new'))
    fail.commit = false
    expect(await store.get('u1')).toEqual(keys('new'))

    fail.commit = true
    await expect(store.remove('u1')).rejects.toThrow('aborted')
  })

  it('removes the keys of all accounts', async () => {
    const { data } = fakeIndexedDb()
    const store = browserKeyStore()
    await store.set('u1', keys('one'))
    await store.set('u2', keys('two'))
    await store.clear()
    expect(data.size).toBe(0)
  })
})

describe('grade keyring', () => {
  it('does not store a key that was still being derived at sign-out', async () => {
    const keyring = new GradeKeyring(memoryKeyStore(), { iterations: 1000 })
    const forgotten = keyring.remember('richtig-langes-passwort', 'u1')
    await keyring.forget('u1')
    await forgotten
    expect(await keyring.keys('u1')).toBeNull()

    const all = keyring.remember('richtig-langes-passwort', 'u1')
    await keyring.forgetAll()
    await all
    expect(await keyring.keys('u1')).toBeNull()

    await keyring.remember('richtig-langes-passwort', 'u1')
    expect(await keyring.keys('u1')).not.toBeNull()
  })
})
