// Local stand-ins for a proxy and an origin, for tests only. They bind to 127.0.0.1, and both
// proxies connect every request to the one origin whatever name it asks for, so a test can use a
// made-up host name (which the router doesn't treat as loopback) and still reach the fake origin.
import { createServer, request as httpRequest, type IncomingMessage, type Server } from 'node:http'
import net, { type AddressInfo, type Socket } from 'node:net'

export interface Started<T = object> {
  port: number
  close(): Promise<void>
  seen: T
}

const listen = <S extends Server | net.Server>(server: S): Promise<number> =>
  new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
  )

function closer(server: Server | net.Server, sockets: Set<Socket>): () => Promise<void> {
  return () =>
    new Promise((resolve) => {
      for (const s of sockets) s.destroy()
      server.close(() => resolve())
    })
}

/** An origin that answers 200 with a fixed body, and counts requests. */
export async function startOrigin(body = 'hello'): Promise<Started<{ requests: number }>> {
  const seen = { requests: 0 }
  const sockets = new Set<Socket>()
  const server = createServer((_req, res) => {
    seen.requests++
    res.setHeader('content-type', 'text/plain')
    res.end(body)
  })
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  const port = await listen(server)
  return { port, seen, close: closer(server, sockets) }
}

export interface HttpProxySeen {
  connects: string[]
  authorizations: (string | undefined)[]
}

/** An HTTP proxy that forwards requests and tunnels CONNECT to `originPort`; with `auth` it answers 407 without it. */
export async function startHttpProxy(
  originPort: number,
  auth?: { username: string; password: string }
): Promise<Started<HttpProxySeen>> {
  const seen: HttpProxySeen = { connects: [], authorizations: [] }
  const sockets = new Set<Socket>()
  const authorised = (req: IncomingMessage): boolean => {
    const header = req.headers['proxy-authorization']
    seen.authorizations.push(header)
    if (!auth) return true
    return header === `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString('base64')}`
  }
  // A plain http:// request arrives as an absolute-URI request, the way a real proxy sees it.
  const server = createServer((req, res) => {
    const target = new URL(String(req.url))
    seen.connects.push(target.host)
    if (!authorised(req)) {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="t"', 'Content-Length': '0' }).end()
      return
    }
    const headers = { ...req.headers }
    delete headers['proxy-authorization']
    const upstream = httpRequest(
      {
        host: '127.0.0.1',
        port: originPort,
        path: target.pathname + target.search,
        method: req.method,
        headers
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(res)
      }
    )
    upstream.on('error', () => res.destroy())
    req.pipe(upstream)
  })
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  server.on('connect', (req: IncomingMessage, client: Socket) => {
    seen.connects.push(String(req.url))
    if (!authorised(req)) {
      client.end(
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="t"\r\nContent-Length: 0\r\n\r\n'
      )
      return
    }
    const upstream = net.connect(originPort, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.pipe(client)
      client.pipe(upstream)
    })
    upstream.on('error', () => client.destroy())
    client.on('error', () => upstream.destroy())
  })
  const port = await listen(server)
  return { port, seen, close: closer(server, sockets) }
}

export interface SocksSeen {
  targets: string[]
  logins: { username: string; password: string }[]
}

/** A SOCKS5 proxy (no auth, or username and password) that connects every request to `originPort`. */
export async function startSocks5(
  originPort: number,
  auth?: { username: string; password: string }
): Promise<Started<SocksSeen>> {
  const seen: SocksSeen = { targets: [], logins: [] }
  const sockets = new Set<Socket>()
  const server = net.createServer((client) => {
    sockets.add(client)
    client.on('close', () => sockets.delete(client))
    client.on('error', () => {})
    let stage: 'greeting' | 'auth' | 'request' | 'piping' = 'greeting'
    let buffer = Buffer.alloc(0)
    client.on('data', (chunk) => {
      if (stage === 'piping') return
      buffer = Buffer.concat([buffer, chunk])
      if (stage === 'greeting') {
        if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return
        const methods = [...buffer.subarray(2, 2 + buffer[1])]
        buffer = buffer.subarray(2 + buffer[1])
        const want = auth ? 0x02 : 0x00
        if (!methods.includes(want)) {
          client.end(Buffer.from([0x05, 0xff]))
          return
        }
        client.write(Buffer.from([0x05, want]))
        stage = auth ? 'auth' : 'request'
      }
      if (stage === 'auth') {
        if (buffer.length < 2) return
        const ulen = buffer[1]
        if (buffer.length < 3 + ulen) return
        const plen = buffer[2 + ulen]
        if (buffer.length < 3 + ulen + plen) return
        const username = buffer.subarray(2, 2 + ulen).toString()
        const password = buffer.subarray(3 + ulen, 3 + ulen + plen).toString()
        buffer = buffer.subarray(3 + ulen + plen)
        seen.logins.push({ username, password })
        const ok = auth !== undefined && username === auth.username && password === auth.password
        client.write(Buffer.from([0x01, ok ? 0x00 : 0x01]))
        if (!ok) {
          client.end()
          return
        }
        stage = 'request'
      }
      if (stage === 'request') {
        if (buffer.length < 5) return
        const atyp = buffer[3]
        let host: string
        let end: number
        if (atyp === 0x03) {
          end = 5 + buffer[4] + 2
          if (buffer.length < end) return
          host = buffer.subarray(5, 5 + buffer[4]).toString()
        } else if (atyp === 0x01) {
          end = 4 + 4 + 2
          if (buffer.length < end) return
          host = [...buffer.subarray(4, 8)].join('.')
        } else {
          client.end(Buffer.from([0x05, 0x08, 0, 1, 0, 0, 0, 0, 0, 0]))
          return
        }
        const port = buffer.readUInt16BE(end - 2)
        seen.targets.push(`${host}:${port}`)
        stage = 'piping'
        const upstream = net.connect(originPort, '127.0.0.1', () => {
          client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]))
          upstream.pipe(client)
          client.pipe(upstream)
        })
        upstream.on('error', () => client.destroy())
        client.on('error', () => upstream.destroy())
      }
    })
  })
  const port = await listen(server)
  return { port, seen, close: closer(server, sockets) }
}

/** A port nothing listens on: bind, note the number, close. */
export async function closedPort(): Promise<number> {
  const server = net.createServer()
  const port = await listen(server)
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}
