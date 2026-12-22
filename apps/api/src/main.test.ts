import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { type IncomingMessage, request } from 'node:http'
import { type AddressInfo, createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address() as AddressInfo
  probe.close()
  await once(probe, 'close')
  return port
}

describe('server process', () => {
  let server: ChildProcess | undefined
  let output = ''

  const printed = async (text: string) => {
    while (!output.includes(text)) {
      if (server?.exitCode !== null) throw new Error(`server exited: ${output}`)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  /** Starts the server and a request whose body is only half sent. */
  const startWithOpenRequest = async () => {
    const port = await freePort()
    output = ''
    server = spawn('bun', ['src/main.ts'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'development',
        DATABASE_URL: 'pglite://memory',
        PORT: String(port),
      },
    })
    const exited = once(server, 'exit')
    for (const stream of [server.stdout, server.stderr]) {
      stream?.on('data', (data) => {
        output += data
      })
    }
    await printed(`listening on http://127.0.0.1:${port}`)
    const open = request({
      port,
      host: '127.0.0.1',
      path: '/api/contact',
      method: 'POST',
      headers: { origin: 'http://localhost:5173', 'content-type': 'application/json', 'content-length': 2 },
    })
    open.on('error', () => {})
    open.write('{')
    // The answer to a second request shows that the server has read the first one.
    await fetch(`http://127.0.0.1:${port}/api/health`)
    return { server, exited, open }
  }

  afterEach(() => {
    server?.kill('SIGKILL')
  })

  it('finishes running requests before it stops', { timeout: 60_000 }, async () => {
    const { server, exited, open } = await startWithOpenRequest()
    server.kill('SIGTERM')
    await printed('[api] stopping')
    const answered = once(open, 'response')
    open.end('}')
    const [response] = (await answered) as [IncomingMessage]
    response.resume()
    expect(response.statusCode).toBe(400)
    expect(await exited).toEqual([0, null])
  })

  it('stops at once on a second signal', { timeout: 60_000 }, async () => {
    const { server, exited } = await startWithOpenRequest()
    server.kill('SIGINT')
    await printed('[api] stopping')
    server.kill('SIGINT')
    expect(await exited).toEqual([1, null])
  })
})
