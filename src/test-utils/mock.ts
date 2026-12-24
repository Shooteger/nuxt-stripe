import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface StripeMockCall {
  method: string
  /** Without the query, which is part of `params` */
  path: string
  /** Query and body. Form values are strings, and a list is an object: `params.line_items[0].price` */
  params: Record<string, unknown>
  /** The account that was really sent */
  account: string | undefined
  idempotencyKey: string | undefined
}

export interface StripeMockReply {
  /** Default: 200 */
  status?: number
  body: unknown
}

export interface StripeMock {
  url: string
  /** For `stripe.server.options` */
  options: { host: string, port: number, protocol: 'http', maxNetworkRetries: 0 }
  calls: StripeMockCall[]
  /** `on('POST /v1/checkout/sessions', …)`, `:name` matches one segment. The last matching route wins */
  on(route: string, reply: (call: StripeMockCall) => StripeMockReply | Promise<StripeMockReply>): void
  /** Forgets all calls and routes */
  reset(): void
  close(): Promise<void>
}

type Params = Record<string, unknown>

// Without a prototype, so `a[__proto__][x]=1` is an ordinary key
const params = (values?: object): Params => Object.assign(Object.create(null), values)
const isObject = (value: unknown): value is Params => typeof value === 'object' && value !== null && !Array.isArray(value)

function addForm(target: Params, form: string) {
  for (const [name, value] of new URLSearchParams(form)) {
    const keys = name.replaceAll(']', '').split('[')
    const last = keys.pop()!
    let node = target
    for (const key of keys) {
      const child = node[key]
      node = isObject(child) ? child : (node[key] = params()) as Params
    }
    node[last] = value
  }
}

async function readCall(req: IncomingMessage): Promise<StripeMockCall> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk)
  const body = Buffer.concat(chunks).toString()
  const [path = '', query = ''] = (req.url ?? '').split('?')

  const received = params()
  addForm(received, query)
  const contentType = req.headers['content-type'] ?? ''
  if (contentType.includes('form-urlencoded')) addForm(received, body)
  if (contentType.includes('json') && body) Object.assign(received, JSON.parse(body, (_key, value) => isObject(value) ? params(value) : value))

  const header = (name: string) => req.headers[name] as string | undefined
  return {
    method: req.method ?? '',
    path,
    params: received,
    account: header('stripe-account') || header('stripe-context'),
    idempotencyKey: header('idempotency-key'),
  }
}

/** `/v1/checkout/sessions/cs_1/expire` is about `{ id: 'cs_1', object: 'checkout.session' }` */
function describePath(path: string) {
  const [version, ...segments] = path.split('/').slice(1)
  let names = version === 'v2' ? ['v2'] : []
  let found: { id: string | undefined, object: string } | undefined
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!
    if (!segment.endsWith('s')) {
      names.push(segment)
      continue
    }
    const singular = segment.replace(/ies$/, 'y').replace(/s$/, '')
    found = { object: [...names, singular].join('.'), id: segments[++i] }
    names = []
  }
  return found ?? { object: names.join('.'), id: undefined }
}

/** A local stand-in for api.stripe.com that records every request */
export async function createStripeMock(options: { port?: number } = {}): Promise<StripeMock> {
  const calls: StripeMockCall[] = []
  const routes: { segments: string[], reply: Parameters<StripeMock['on']>[1] }[] = []
  let requests = 0

  function defaultReply({ method, path }: StripeMockCall, count: number): StripeMockReply {
    if (method !== 'POST') {
      return { status: 404, body: { error: { type: 'invalid_request_error', code: 'resource_missing', message: `The Stripe mock has no route for ${method} ${path}` } } }
    }
    const { object, id = `${object.replaceAll('.', '_')}_mock_${count}` } = describePath(path)
    return { body: { id, object } }
  }

  async function answer(req: IncomingMessage, count: number): Promise<StripeMockReply> {
    const call = await readCall(req)
    calls.push(call)
    const requested = `${call.method} ${call.path}`.split('/')
    const route = routes.findLast(({ segments }) =>
      segments.length === requested.length && segments.every((segment, i) => segment.startsWith(':') || segment === requested[i]))
    return route ? await route.reply(call) : defaultReply(call, count)
  }

  const server = createServer(async (req, res) => {
    const count = ++requests
    const { status = 200, body } = await answer(req, count).catch((error: unknown): StripeMockReply =>
      ({ status: 500, body: { error: { type: 'api_error', message: `The Stripe mock failed: ${error}` } } }))
    res.writeHead(status, { 'content-type': 'application/json', 'request-id': `req_mock_${count}` })
    res.end(JSON.stringify(body))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${port}`,
    options: { host: '127.0.0.1', port, protocol: 'http', maxNetworkRetries: 0 },
    calls,
    on(route, reply) {
      if (!/^[A-Z]+ \/\S+$/.test(route)) throw new Error(`Expected a route like 'POST /v1/customers', got '${route}'`)
      routes.push({ segments: route.split('/'), reply })
    },
    reset() {
      calls.length = 0
      routes.length = 0
    },
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}
