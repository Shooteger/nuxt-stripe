import { createServer } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createActions, readOnlyReason } from '../../src/devtools/actions'
import type { Setup } from '../../src/devtools/actions'
import { registerAgentTools } from '../../src/devtools/agent'
import type { AgentHost, Overview } from '../../src/devtools/agent'
import { createState } from '../../src/devtools/state'

const received: { url?: string, headers: IncomingHttpHeaders, body: string }[] = []
let answer = { status: 200, headers: {}, body: '{"received":true}' }

const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  received.push({ url: req.url, headers: req.headers, body })
  res.writeHead(answer.status, answer.headers).end(answer.body)
})
beforeAll(() => new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)))
afterAll(() => server.close())
beforeEach(() => {
  received.length = 0
  answer = { status: 200, headers: {}, body: '{"received":true}' }
})

const route = (route: string, exact = true) => ({ route, exact, isolated: exact, method: 'post', file: `/app/server${route}.post.ts` })

function start({ mode = 'test', ...changes }: Partial<Setup> & { mode?: string } = {}) {
  const setup: Setup = {
    address: server.address() as AddressInfo,
    https: false,
    baseURL: '/',
    authorization: true,
    allowedHosts: [],
    routes: [route('/api/webhook')],
    ...changes,
  }
  const state = createState(() => {})
  state.add({ v: 1, kind: 'config', at: 1, mode: mode as 'test', isWrongKey: false, secretNames: ['platform'], maskedKeys: {}, stripeVersion: '1', apiVersion: '1' })

  const signed: object[] = []
  const actions = createActions({ state, setup: () => setup, send: (message) => {
    signed.push(message)
    queueMicrotask(() => actions.onMessage({ v: 1, kind: 'signed', id: message.id, headers: { 'stripe-signature': 'signed' } }))
  } })
  function addWebhook(fields: object = {}) {
    state.add({ v: 1, kind: 'webhook', at: 1, path: '/api/webhook', replay: false, thin: false, id: 'evt_1', type: 'invoice.paid', source: 'platform', outcome: 'handled', status: 200, duration: 1, body: '{"id":"evt_1" }', ...fields } as never)
    return state.webhooks[0]!.key
  }
  return { actions, state, setup, signed, addWebhook }
}

const REFUSED: [string, Parameters<typeof start>[0]][] = [
  ['a live key', { mode: 'live' }],
  ['a key that is not recognized', { mode: 'unknown' }],
  ['no key', { mode: 'none' }],
  ['disableAuthorization', { authorization: false }],
  ['a server on every interface', { address: { address: '0.0.0.0', family: 'IPv4', port: 1 } }],
  ['a server on every IPv6 interface', { address: { address: '::', family: 'IPv6', port: 1 } }],
  ['a server in the network', { address: { address: '192.168.1.5', family: 'IPv4', port: 1 } }],
  ['a server without an address', { address: undefined }],
  ['every allowed host', { allowedHosts: true }],
  ['a tunnel host', { allowedHosts: ['localhost', 'demo.trycloudflare.com'] }],
  ['a host that only starts like localhost', { allowedHosts: ['localhost.example.com'] }],
  ['a host that only starts like 127.0.0.1', { allowedHosts: ['127.0.0.1.example.com'] }],
]

describe('when events can only be read', () => {
  it.each(REFUSED)('sends nothing with %s', async (_, changes) => {
    const { actions, signed, addWebhook } = start(changes)

    await expect(actions.replay(addWebhook())).rejects.toThrow('Not possible, because')
    await expect(actions.trigger({ type: 'invoice.paid' })).rejects.toThrow('Not possible, because')
    await expect(actions.request({ kind: 'key' })).rejects.toThrow('Not possible, because')
    expect(signed).toEqual([])
    expect(received).toEqual([])
  })

  it('allows the names and addresses of this machine', () => {
    const { state, setup } = start({ allowedHosts: ['localhost', '.localhost', 'app.localhost', '127.0.0.1', '[::1]'] })

    expect(readOnlyReason(state, setup)).toBeUndefined()
    expect(readOnlyReason(state, { ...setup, address: { address: '::1', family: 'IPv6', port: 1 } })).toBeUndefined()
  })

  it('checks again after the server has signed', async () => {
    const { actions, setup, addWebhook } = start()
    const replay = actions.replay(addWebhook())
    setup.allowedHosts = true

    await expect(replay).rejects.toThrow('Not possible, because')
    expect(received).toEqual([])
  })

  it('checks again after the server has answered, before the key goes to the Stripe CLI', async () => {
    const { actions, setup, signed } = start()
    const request = actions.request({ kind: 'key' })
    actions.onMessage({ v: 1, kind: 'answer', id: (signed[0] as { id: string }).id, key: 'sk_test_1' })
    setup.allowedHosts = true

    await expect(request).rejects.toThrow('Not possible, because')
  })

  it('takes the trigger tool away from agents and gives it back', () => {
    const tools = new Set<string>()
    const host: AgentHost = { registerTool: ({ id }) => {
      tools.add(id)
      return { unregister: () => tools.delete(id) }
    } }
    const { state, actions } = start()
    let readOnly: string | undefined = 'the server uses a live key'
    const update = registerAgentTools(host, state, actions, () => ({ readOnly }) as Overview)

    update()
    expect([...tools]).toEqual(['nuxt-stripe:config', 'nuxt-stripe:webhooks', 'nuxt-stripe:requests', 'nuxt-stripe:accounts'])
    readOnly = undefined
    update()
    expect(tools).toContain('nuxt-stripe:trigger')
    readOnly = 'the server uses a live key'
    update()
    expect(tools).not.toContain('nuxt-stripe:trigger')
  })

  it('tells agents about accounts without asking Stripe', async () => {
    const { state, actions, signed } = start()
    const tools = new Map<string, (args: object) => unknown>()
    registerAgentTools({ registerTool: ({ id, handler }) => {
      tools.set(id, handler as never)
      return { unregister: () => {} }
    } }, state, actions, () => ({}) as Overview)
    state.add({ v: 1, kind: 'request', at: 0, method: 'GET', path: '/v1/balance', stripeAccount: 'acct_1', status: 200, elapsed: 1 } as never)
    const lastUse = { time: '1970-01-01T00:00:00.000Z', by: 'GET /v1/balance' }

    expect(await tools.get('nuxt-stripe:accounts')!({})).toEqual([{ id: 'acct_1', api: 'v1', lastUse, state: undefined }])
    state.addAccounts([{ id: 'acct_1', api: 'v1', state: { status: 'restricted', charges: false, payouts: false, requirements: ['external_account'], deadline: 0 } }])
    expect(await tools.get('nuxt-stripe:accounts')!({})).toMatchObject([{ lastUse, state: { status: 'restricted', requirements: ['external_account'], loaded: expect.any(String) } }])
    expect(signed).toEqual([])
  })
})

describe('replay', () => {
  it('sends the original body again, signed with the same secret', async () => {
    const { actions, signed, addWebhook } = start({ baseURL: '/shop/' })
    await actions.replay(addWebhook({ path: '/shop/api/webhook' }))

    expect(signed).toMatchObject([{ body: '{"id":"evt_1" }', source: 'platform' }])
    expect(received).toMatchObject([{
      url: '/shop/api/webhook',
      body: '{"id":"evt_1" }',
      headers: { 'stripe-signature': 'signed', 'x-nuxt-stripe-replay': '1' },
    }])
  })

  it.each([
    ['of a path that is not a webhook route', { path: '/api/admin/delete' }, {}],
    ['of a path in another form', { path: '//evil.example/api/webhook' }, {}],
    ['of a route that is not exact', {}, { routes: [route('/api/webhook', false)] }],
    ['without a body', { body: undefined }, {}],
  ])('refuses a webhook %s', async (_, entry, changes) => {
    const { actions, addWebhook } = start(changes)

    await expect(actions.replay(addWebhook(entry))).rejects.toThrow('cannot be sent again')
    expect(received).toEqual([])
  })

  it('does not follow a redirect with the signed body', async () => {
    answer = { status: 307, headers: { location: '/api/other' }, body: '' }
    const { actions, addWebhook } = start()

    await expect(actions.replay(addWebhook())).rejects.toThrow('redirect (307)')
    expect(received).toHaveLength(1)
  })
})

describe('trigger', () => {
  it('sends a test event and returns the error code of the route', async () => {
    answer = { status: 500, headers: {}, body: '{"received":false,"code":"NUXT_STRIPE_E015"}' }
    const { actions } = start()

    expect(await actions.trigger({ type: 'invoice.paid', account: 'acct_1' })).toEqual({ status: 500, code: 'NUXT_STRIPE_E015' })
    expect(JSON.parse(received[0]!.body)).toMatchObject({ object: 'event', type: 'invoice.paid', account: 'acct_1', livemode: false })
    expect(received[0]!.headers).not.toHaveProperty('x-nuxt-stripe-replay')
  })

  it('names the account in the object of a v2 account event, as Stripe does', async () => {
    const { actions } = start()
    await actions.trigger({ type: 'v2.core.account.closed', account: 'acct_1' })

    const event = JSON.parse(received[0]!.body)
    expect(event).toMatchObject({ related_object: { id: 'acct_1', url: '/v2/core/accounts/acct_1' } })
    expect(event).not.toHaveProperty('context')
  })

  it.each([
    [{ path: 'http://evil.example/' }, 'not a webhook route'],
    [{ path: '/api/a/../admin' }, 'not a webhook route'],
    [{ path: '/api/shared' }, 'not a webhook route'],
    [{ path: ['/api/a'] }, 'not a webhook route'],
    [{}, 'more than one webhook route'],
    [{ path: '/api/a', type: 'invoice.paid\r\nx: y' }, '`type`'],
    [{ path: '/api/a', account: 'cus_1' }, '`account`'],
  ])('refuses %j', async (input, message) => {
    const { actions } = start({ routes: [route('/api/a'), route('/api/b'), route('/api/shared', false)] })

    await expect(actions.trigger({ type: 'invoice.paid', ...input })).rejects.toThrow(message)
    expect(received).toEqual([])
  })
})
