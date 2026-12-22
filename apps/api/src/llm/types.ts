/**
 * The provider-neutral interface the chat uses to talk to a language model. Everything above this file (tools,
 * prompts, routes) depends only on these types, so a different provider or a local model needs one new client and
 * no other change.
 */

/** A function the model may call. `parameters` is a JSON Schema object. */
export interface LlmToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface LlmToolCall {
  id: string
  name: string
  /** The arguments as the model wrote them: a JSON text that still needs validating. */
  arguments: string
}

export type LlmMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string }

export interface LlmRequest {
  /** Overrides the client's configured model for this request. */
  model?: string
  messages: LlmMessage[]
  tools?: LlmToolDefinition[]
  /** "none" keeps the tools described, as earlier tool calls need them, but asks for an answer without a call. */
  toolChoice?: 'none'
  maxTokens?: number
  temperature?: number
  signal?: AbortSignal
}

export interface LlmUsage {
  promptTokens: number
  completionTokens: number
  /** What the call cost in the provider's credits (USD for OpenRouter), when the provider reports it. */
  cost: number | null
}

/** Spending of the configured API key in the provider's credits, for the admin dashboard. */
export interface LlmCredits {
  /** All time. */
  used: number
  /** The provider's current day, week and month (UTC for OpenRouter), when reported. */
  usedToday: number | null
  usedThisWeek: number | null
  usedThisMonth: number | null
  /** The key's spending cap and what is left of it; null when the key has no cap. */
  limit: number | null
  remaining: number | null
}

export interface LlmResponse {
  content: string
  toolCalls: LlmToolCall[]
  /** Why the model stopped, as the provider reports it, e.g. "stop", "tool_calls" or "length". */
  finishReason: string | null
  usage: LlmUsage | null
  /** The model that actually answered; providers may route to a fallback. */
  model: string
}

export interface LlmClient {
  /** The configured model id, for the admin dashboard. */
  readonly model: string
  complete(request: LlmRequest): Promise<LlmResponse>
  /** The key's spending so far, if the provider can report it. */
  credits?(signal?: AbortSignal): Promise<LlmCredits>
  /** What the provider knows about a model id; null when there is no such model. */
  describeModel?(id: string, signal?: AbortSignal): Promise<LlmModelInfo | null>
}

export interface LlmModelInfo {
  id: string
  name: string
  /** Providers currently serving the model. */
  providers: number
  /** Whether at least one provider accepts tool definitions, which the chat needs. */
  supportsTools: boolean
  /** Every provider serves the model at no charge. */
  free: boolean
  /** The cheapest provider with tool support, in USD per million tokens; null when there is none. */
  pricing: { prompt: number; completion: number } | null
  contextLength: number | null
}

/**
 * - `unavailable`: network error or a provider-side failure (5xx); worth retrying later.
 * - `timeout`: no answer in time.
 * - `rate_limited`: the provider throttles this key.
 * - `rejected`: the provider refused the request (invalid key, no credit, invalid input).
 * - `invalid_response`: the answer did not have the expected shape.
 */
export type LlmErrorKind = 'unavailable' | 'timeout' | 'rate_limited' | 'rejected' | 'invalid_response'

export class LlmError extends Error {
  override readonly name = 'LlmError'
  readonly kind: LlmErrorKind
  readonly status: number | undefined

  constructor(kind: LlmErrorKind, message: string, status?: number) {
    super(message)
    this.kind = kind
    this.status = status
  }
}
