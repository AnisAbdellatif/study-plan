import { useSyncExternalStore } from 'react'
import { currentLocale } from '../i18n/index.ts'
import { ApiError, type ChatReply, chatApi } from '../lib/api.ts'

/** Earlier messages sent along with a question; the API accepts at most 20. */
const HISTORY_LIMIT = 20

export interface Entry {
  role: 'user' | 'assistant'
  content: string
  modules?: ChatReply['modules']
}

export type AskError = 'quota' | 'unavailable' | 'failed'

interface Conversation {
  entries: readonly Entry[]
  draft: string
  error: AskError | null
  /** The request that waits for an answer. */
  pending: AbortController | null
}

const EMPTY: Conversation = { entries: [], draft: '', error: null, pending: null }

/**
 * One conversation per user and plan, so an answer always lands where it was asked and closing the assistant loses
 * nothing. Only in memory: a reload forgets them, as the privacy policy says.
 */
const conversations = new Map<string, Conversation>()
const listeners = new Set<() => void>()

const keyOf = (userId: string, planId: string): string => `${userId} ${planId}`
const read = (key: string): Conversation => conversations.get(key) ?? EMPTY

function update(key: string, change: Partial<Conversation>): void {
  conversations.set(key, { ...read(key), ...change })
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useConversation(userId: string | null, planId: string | null): Conversation {
  return useSyncExternalStore(subscribe, () => (userId && planId ? read(keyOf(userId, planId)) : EMPTY))
}

export const setDraft = (userId: string, planId: string, draft: string): void =>
  update(keyOf(userId, planId), { draft })

/** Starts over and gives up on an answer that is still on its way. What is typed in the box stays. */
export function clearConversation(userId: string, planId: string): void {
  const key = keyOf(userId, planId)
  read(key).pending?.abort()
  update(key, { ...EMPTY, draft: read(key).draft })
}

/** Forgets every conversation that is not this user's; all of them once signed out. */
export function forgetOtherConversations(userId: string | null): void {
  for (const [key, { pending }] of conversations) {
    if (userId && key.startsWith(keyOf(userId, ''))) continue
    pending?.abort()
    conversations.delete(key)
  }
  for (const listener of listeners) listener()
}

/** Returns the messages left today, or undefined if there was no answer. */
export async function ask(
  userId: string,
  planId: string,
  question: string,
): Promise<ChatReply['remaining'] | undefined> {
  const key = keyOf(userId, planId)
  const before = read(key)
  const text = question.trim()
  if (!text || before.pending) return
  const pending = new AbortController()
  const entries: Entry[] = [...before.entries, { role: 'user', content: text }]
  update(key, { entries, draft: question === before.draft ? '' : before.draft, error: null, pending })
  // False once the conversation was cleared or its user signed out.
  const current = () => read(key).pending === pending
  try {
    const reply = await chatApi.send(
      {
        planId,
        locale: currentLocale(),
        messages: entries
          .filter((entry) => entry.content.trim() !== '')
          .slice(-HISTORY_LIMIT)
          .map(({ role, content }) => ({ role, content })),
      },
      pending.signal,
    )
    if (current()) {
      const answer: Entry = { role: 'assistant', content: reply.reply, modules: reply.modules }
      update(key, { entries: [...entries, answer], pending: null })
    }
    return reply.remaining
  } catch (caught) {
    const code = caught instanceof ApiError ? caught.code : ''
    const error =
      code === 'chat_quota_exceeded' ? 'quota' : code === 'chat_unavailable' ? 'unavailable' : 'failed'
    if (current()) {
      // The question goes back into the box, before anything typed since, so trying again is one tap.
      const draft = [text, read(key).draft].filter((part) => part.trim() !== '').join('\n\n')
      update(key, { entries: before.entries, draft, error, pending: null })
    }
    return error === 'quota' ? 0 : undefined
  }
}
