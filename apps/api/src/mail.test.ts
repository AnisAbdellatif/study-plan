import { type AddressInfo, createServer } from 'node:net'
import { describe, expect, it } from 'vitest'
import { calendarChangesMail, createSmtpMailer, describeSmtpUrl } from './mail.ts'

describe('describeSmtpUrl', () => {
  it('shows host, port, TLS mode and the decoded login name, never the password', () => {
    const server = describeSmtpUrl('smtps://noreply%40study-plan.de:geheim!@mail.spacemail.com:465')
    expect(server).toEqual({
      host: 'mail.spacemail.com',
      port: 465,
      secure: true,
      username: 'noreply@study-plan.de',
    })
    expect(JSON.stringify(server)).not.toContain('geheim')
  })

  it('fills in the default ports', () => {
    expect(describeSmtpUrl('smtps://u:p@mail.example.org')).toMatchObject({ port: 465, secure: true })
    expect(describeSmtpUrl('smtp://u:p@mail.example.org')).toMatchObject({ port: 587, secure: false })
  })

  it('returns null for something that is not a URL', () => {
    expect(describeSmtpUrl('not a url')).toBeNull()
  })
})

describe('SMTP mailer check', () => {
  it('reports an unreachable server as a failure without throwing or leaking the password', async () => {
    const mailer = createSmtpMailer('smtp://user:very-secret-password@127.0.0.1:1', 'test@example.org')
    const result = await mailer.verify()
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain('very-secret-password')
    expect(mailer.status()).toMatchObject({ transport: 'smtp', lastSuccess: null, lastFailure: null })
  })

  it('refuses a server without TLS unless it runs on the same machine', async () => {
    const server = createServer((socket) => {
      socket.write('220 test\r\n')
      socket.on('data', (data) => {
        const command = data.toString().slice(0, 4).toUpperCase()
        socket.write(command === 'STAR' ? '502 no TLS\r\n' : '250 ok\r\n')
      })
      socket.on('error', () => {})
    })
    await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve))
    const { port } = server.address() as AddressInfo
    const check = (host: string) => createSmtpMailer(`smtp://${host}:${port}`, 'test@example.org').verify()
    // 0.0.0.0 reaches the same server, but is not one of the loopback names.
    expect((await check('0.0.0.0')).ok).toBe(false)
    expect((await check('127.0.0.1')).ok).toBe(true)
    server.close()
  })
})

describe('calendarChangesMail', () => {
  const links = {
    calendarUrl: 'https://a.test/c',
    unsubscribeUrl: 'https://a.test/u',
    oneClickUrl: 'https://a.test/o',
  }
  const items = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      kind: 'cancelled' as const,
      title: `Kurs ${index}`,
      start: '2027-01-11T08:00:00.000Z',
    }))

  it('counts the changes it leaves out in singular and plural', () => {
    expect(calendarChangesMail('a@a.test', items(16), links, 'de').text).toContain(
      '… und 1 weitere Änderung.',
    )
    expect(calendarChangesMail('a@a.test', items(16), links, 'en').text).toContain('… and 1 more change.')
    expect(calendarChangesMail('a@a.test', items(17), links, 'de').text).toContain(
      '… und 2 weitere Änderungen.',
    )
    expect(calendarChangesMail('a@a.test', items(17), links, 'en').text).toContain('… and 2 more changes.')
  })

  it('shows the old and new end when only the end moved', () => {
    const start = '2027-01-11T08:00:00.000Z'
    const moved = {
      kind: 'moved' as const,
      title: 'Analysis I',
      start,
      previousStart: start,
      previousEnd: '2027-01-11T09:30:00.000Z',
      end: '2027-01-11T10:00:00.000Z',
    }
    expect(calendarChangesMail('a@a.test', [moved], links, 'de').text).toMatch(/09:00.* – .*10:30 → .*11:00/)
  })
})
