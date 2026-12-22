import { describe, expect, it } from 'vitest'
import { clientKey, createRateLimiter } from './rate-limit.ts'

describe('createRateLimiter', () => {
  it('allows the limit per window and resets afterwards', () => {
    let time = 0
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => time })
    expect([limiter.allow('a'), limiter.allow('a'), limiter.allow('a')]).toEqual([true, true, false])
    expect(limiter.allow('b')).toBe(true)
    time = 1000
    expect(limiter.allow('a')).toBe(true)
  })

  it('forgets only the oldest client when the table is full', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0, maxKeys: 2 })
    limiter.allow('old')
    limiter.allow('blocked')
    expect(limiter.allow('new')).toBe(true)
    expect(limiter.allow('blocked')).toBe(false)
    expect(limiter.allow('old')).toBe(true)
  })

  it('reads the address our outermost proxy saw, not what the client claims', () => {
    const key = (value: string) => clientKey(new Headers({ 'x-forwarded-for': value }), ['x-forwarded-for'])
    expect(key('203.0.113.7')).toBe('203.0.113.7')
    expect(key('198.51.100.1, 10.0.0.9, 203.0.113.7, 172.18.0.5')).toBe('203.0.113.7')
    expect(key('::ffff:203.0.113.7, ::ffff:172.18.0.5')).toBe('203.0.113.7')
    expect(key('192.168.1.4, 192.168.1.5')).toBe('192.168.1.5')
    expect(key('not an address')).toBe('unknown')
  })

  it('counts an IPv6 network of one connection as one client', () => {
    const key = (value: string) => clientKey(new Headers({ 'x-real-ip': value }), ['x-real-ip'])
    expect(key('2001:db8:1:2:aaaa::1')).toBe(key('2001:DB8:0001:2::ffff'))
    expect(key('2001:db8:1:3::1')).not.toBe(key('2001:db8:1:2::1'))
    expect(key('2001:db8::1')).toBe('2001:db8:0:0::/64')
  })

  it('reads the address from a trusted proxy header only when configured', () => {
    const headers = new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' })
    expect(clientKey(headers, ['x-forwarded-for'])).toBe('203.0.113.7')
    expect(clientKey(headers, undefined)).toBe('unknown')
  })
})
