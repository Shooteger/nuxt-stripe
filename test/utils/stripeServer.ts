import { createServer } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface SentRequest {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: string
}

type Reply = { status?: number, headers?: Record<string, string>, body?: unknown } | 'disconnect'

/** A local server in the place of api.stripe.com that records the whole request. `reply` can be replaced */
export async function startStripeServer() {
  const requests: SentRequest[] = []
  const api = {
    requests,
    reply: (_request: SentRequest): Reply => ({}),
    options: { host: '127.0.0.1', port: 0, protocol: 'http' as const, maxNetworkRetries: 0 },
    reset() {
      requests.length = 0
      api.reply = () => ({})
    },
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req.setEncoding('utf8')) body += chunk
    const request = { method: req.method!, url: req.url!, headers: req.headers, body }
    requests.push(request)

    const reply = api.reply(request)
    if (reply === 'disconnect') return req.socket.destroy()
    res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', 'request-id': 'req_local', ...reply.headers })
    res.end(JSON.stringify(reply.body ?? { id: 'obj_1', object: 'object' }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  api.options.port = (server.address() as AddressInfo).port
  return api
}
