import { isIP } from 'node:net'

/**
 * A small fixed-window limiter kept in memory. It protects public endpoints such as share links that Better Auth's
 * rate limiter does not cover. Counters vanish on restart, which is fine for abuse protection.
 */
export interface RateLimiter {
  allow(key: string): boolean
}

export interface RateLimiterOptions {
  limit: number
  windowMs: number
  now?: () => number
  /** Upper bound on tracked clients, so the map cannot grow without limit. */
  maxKeys?: number
}

export function createRateLimiter({
  limit,
  windowMs,
  now = Date.now,
  maxKeys = 10_000,
}: RateLimiterOptions): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>()
  return {
    allow(key) {
      const time = now()
      const current = windows.get(key)
      if (!current || time - current.start >= windowMs) {
        // Set again at the end, so the map stays ordered by start and a full table drops the oldest window only.
        windows.delete(key)
        if (windows.size >= maxKeys) windows.delete(windows.keys().next().value ?? '')
        windows.set(key, { start: time, count: 1 })
        return true
      }
      current.count += 1
      return current.count <= limit
    },
  }
}

const PRIVATE_ADDRESS =
  /^(?:10\.|127\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|::1$|f[cd][\da-f]{2}:|fe[89ab][\da-f]:)/i

/**
 * The visitor's address from the trusted proxy header. Each proxy appends the address it was called from, so
 * everything a client sends stands to the left: the last public entry was added by our outermost proxy, and the
 * private ones after it are our own proxies calling each other (Caddy, kamal-proxy).
 */
export function clientIp(
  headers: Headers,
  ipAddressHeaders: readonly string[] | undefined,
): string | undefined {
  for (const name of ipAddressHeaders ?? []) {
    const entries = (headers.get(name) ?? '')
      .split(',')
      .map((entry) => entry.trim().replace(/^::ffff:(?=\d+\.)/i, ''))
    const address = entries.findLast((entry) => !PRIVATE_ADDRESS.test(entry)) ?? entries.at(-1)
    if (address && isIP(address)) return address
  }
  return undefined
}

/** The first four groups of an IPv6 address. One connection usually gets a whole /64 to pick addresses from. */
function ipv6Network(address: string): string {
  const [head = '', tail] = address.toLowerCase().replace(/%.*$/, '').split('::')
  const groups = head ? head.split(':') : []
  const rest = tail ? tail.split(':') : []
  if (tail !== undefined)
    groups.push(...Array(Math.max(0, 8 - groups.length - rest.length)).fill('0'), ...rest)
  return `${groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(':')}::/64`
}

/** The rate-limit bucket of a visitor, or one shared bucket when the address is unknown. */
export function clientKey(headers: Headers, ipAddressHeaders: readonly string[] | undefined): string {
  const address = clientIp(headers, ipAddressHeaders)
  if (!address) return 'unknown'
  return isIP(address) === 6 ? ipv6Network(address) : address
}
