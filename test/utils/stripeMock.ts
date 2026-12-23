import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface RecordedRequest {
  method: string
  path: string
  authorization: string | undefined
}

/**
 * A local stand-in for api.stripe.com, so no test needs the network. It records every request and
 * answers like Stripe does for a wrong key. Point stripe-node at it with `options`.
 */
export async function startStripeMock() {
  const requests: RecordedRequest[] = []
  const server = createServer((req, res) => {
    requests.push({ method: req.method ?? '', path: req.url ?? '', authorization: req.headers.authorization })
    req.resume()
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { type: 'invalid_request_error', message: 'Invalid API Key provided (local mock)' } }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))

  return {
    requests,
    options: { host: '127.0.0.1', port: (server.address() as AddressInfo).port, protocol: 'http' as const },
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}
