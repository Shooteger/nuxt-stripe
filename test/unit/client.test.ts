import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Stripe from 'stripe'
import * as nitro2 from '../../src/runtime/server/legacy'
import * as nuxt from '../../src/runtime/server/services'
import { runtime } from '../utils/serverRuntime'
import { startStripeServer } from '../utils/stripeServer'

vi.mock('nuxt/server', async original => (await import('../utils/serverRuntime')).mockNuxtServer(await original()))
vi.mock('nitropack/runtime', async () => (await import('../utils/serverRuntime')).nitropackRuntime)

const api = await startStripeServer()
afterAll(() => api.close())

// Up to stripe 21, an object that only has names of request options is read as options, also in the
// place of the parameters. Later versions send it as parameters. Asked from the SDK itself, without
// a request: the version in the package is not reliable (22.0.0 says 21.0.1)
const readsOptions = await (async () => {
  let isOption = false
  const answer = { getStatusCode: () => 200, getHeaders: () => ({}), getRawResponse: () => ({}), toStream: () => null, toJSON: async () => ({ object: 'list', data: [] }) }
  const httpClient = {
    getClientName: () => 'probe',
    makeRequest: async (...args: unknown[]) => {
      isOption = 'Stripe-Account' in (args[4] as object)
      return answer
    },
  }
  await new Stripe('sk_test_probe', { httpClient: httpClient as never, maxNetworkRetries: 0 }).customers.list({ stripeAccount: 'acct_probe' } as never)
  return isOption
})()
const newEvent = () => ({ context: {} })
const setConfig = (stripe: Record<string, unknown>) => {
  runtime.config = { stripe: { options: api.options, ...stripe } }
}

// A key of its own for each test: the platform clients live as long as the process
let keys = 0
let secretKey: string

beforeEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  runtime.reset()
  api.reset()
  secretKey = `sk_test_${++keys}`
  setConfig({ secretKey })
})

const accountsOfRequests = () => api.requests.map(({ headers }) => headers['stripe-account'])

describe.each([
  { variant: 'nuxt/server', ...nuxt },
  { variant: 'nitropack/runtime', ...nitro2 },
])('server client ($variant)', ({ variant, useServerStripe, createServerStripe }) => {
  describe('platform', () => {
    it('is one client for all events and for the code outside of a request', async () => {
      const stripe = useServerStripe(newEvent())

      expect(stripe).toBeInstanceOf(Stripe)
      expect(useServerStripe(newEvent())).toBe(stripe)
      expect(createServerStripe()).toBe(stripe)

      await stripe.balance.retrieve()
      expect(api.requests[0]!.headers.authorization).toBe(`Bearer ${secretKey}`)
      expect(accountsOfRequests()).toEqual([undefined])
    })

    it('reads the config of its own runtime for each call', () => {
      const event = newEvent()
      useServerStripe(event)
      useServerStripe(event)
      createServerStripe()

      // Nitro 2 applies the env for each event (bindings on Cloudflare), `nuxt/server` has one config
      expect(runtime.configReads).toEqual(variant === 'nuxt/server'
        ? { nuxt: [[], [], []], nitro2: [] }
        : { nuxt: [], nitro2: [[event], [event], [undefined]] })
    })

    it('uses the configured options, also from a frozen runtime config', () => {
      runtime.config = Object.freeze({ stripe: Object.freeze({ secretKey, options: Object.freeze({ maxNetworkRetries: 4, apiVersion: '2025-01-27.acacia' }) }) })
      const stripe = useServerStripe(newEvent())

      expect(stripe.getMaxNetworkRetries()).toBe(4)
      expect(stripe.getApiField('version')).toBe('2025-01-27.acacia')
    })

    it('does not depend on the order of the options', () => {
      setConfig({ secretKey, options: { timeout: 1000, maxNetworkRetries: 1 } })
      const stripe = useServerStripe(newEvent())
      setConfig({ secretKey, options: { maxNetworkRetries: 1, timeout: 1000 } })
      expect(useServerStripe(newEvent())).toBe(stripe)
      setConfig({ secretKey, options: { maxNetworkRetries: 2, timeout: 1000 } })
      expect(useServerStripe(newEvent())).not.toBe(stripe)
    })

    it('never mixes two keys in parallel requests', async () => {
      await Promise.all(Array.from({ length: 40 }, async (_, i) => {
        setConfig({ secretKey: `${secretKey}_${i % 2}` })
        const stripe = useServerStripe(newEvent())
        await stripe.customers.retrieve(`cus_${i % 2}`)
      }))

      expect(api.requests).toHaveLength(40)
      for (const { url, headers } of api.requests) {
        expect(headers.authorization).toBe(`Bearer ${secretKey}_${url.at(-1)}`)
      }
    })

    it('keeps the ten clients that were used last', () => {
      const get = (n: number) => {
        setConfig({ secretKey: `${secretKey}_${n}` })
        return useServerStripe(newEvent())
      }
      const clients = Array.from({ length: 10 }, (_, n) => get(n))
      expect(get(0)).toBe(clients[0])
      get(10)

      expect(get(0)).toBe(clients[0])
      expect(get(1)).not.toBe(clients[1])
    })
  })

  describe('config errors', () => {
    it.each(['', undefined])('names the variable when there is no key (%j)', (key) => {
      setConfig({ secretKey: key })
      expect(() => useServerStripe(newEvent())).toThrowError(/NUXT_STRIPE_E001.*NUXT_STRIPE_SECRET_KEY/)
      expect(() => createServerStripe({ stripeAccount: 'acct_1' })).toThrowError(/NUXT_STRIPE_E001/)
    })

    it('throws the same when the module is not installed', () => {
      runtime.config = {}
      expect(() => createServerStripe()).toThrowError(/NUXT_STRIPE_E001/)
    })

    it('names the old variable, without its value', () => {
      vi.stubEnv('NUXT_STRIPE_KEY', 'sk_live_from_old_env')
      setConfig({ secretKey: '' })
      expect(() => useServerStripe(newEvent())).toThrowError(/NUXT_STRIPE_E001.*no longer read: NUXT_STRIPE_KEY/)
      expect(() => useServerStripe(newEvent())).not.toThrowError(/sk_live_from_old_env/)
    })

    it.each(['pk_test_wrong_slot', ' pk_live_wrong_slot', 'whsec_wrong_slot', '\'sk_live_wrong_slot\'', '"sk_live_wrong_slot"', '`sk_live_wrong_slot`', '“sk_live_wrong_slot”', 'Bearer sk_live_wrong_slot', 'NUXT_STRIPE_SECRET_KEY=rk_live_wrong_slot'])('rejects a key that is no secret key, without its value (%s)', (key) => {
      setConfig({ secretKey: key })
      expect(() => useServerStripe(newEvent())).toThrowError(/NUXT_STRIPE_E002/)
      expect(() => useServerStripe(newEvent())).not.toThrowError(/wrong_slot/)
    })

    it.each([undefined, null, {}, 'event'])('throws without an event (%j)', (event) => {
      expect(() => useServerStripe(event as never)).toThrowError(/NUXT_STRIPE_E003/)
    })

    it('does not keep a client whose options the SDK rejects', () => {
      setConfig({ secretKey, options: { notAStripeOption: true } })
      expect(() => useServerStripe(newEvent())).toThrowError(/Config object may only contain/)
      expect(() => useServerStripe(newEvent())).toThrowError(/Config object may only contain/)
    })
  })

  describe('connected account', () => {
    it('creates a client for each call that sends the account', async () => {
      const event = newEvent()
      const stripe = useServerStripe(event, { stripeAccount: 'acct_1' })
      await stripe.balance.retrieve()
      await createServerStripe({ stripeAccount: 'acct_2' }).balance.retrieve()

      expect(accountsOfRequests()).toEqual(['acct_1', 'acct_2'])
      expect(useServerStripe(event, { stripeAccount: 'acct_1' })).not.toBe(stripe)
    })

    it.each([
      undefined, null, {}, 'acct_1',
      ...[undefined, null, '', 'acct_', 'acct_1\n', ' acct_1', 'acct_1/x', 'cus_1', 1, ['acct_1']].map(stripeAccount => ({ stripeAccount })),
    ])('never becomes the platform account when the second argument is %j', (scope) => {
      expect(() => useServerStripe(newEvent(), scope as never)).toThrowError(/NUXT_STRIPE_E004/)
      expect(() => createServerStripe(scope as never)).toThrowError(/NUXT_STRIPE_E004/)
    })
  })
})

// The build of the SDK for edge runtimes has no Node client: `createNodeHttpClient` throws there
describe.each(['node', 'fetch'])('requests with the %s client', (type) => {
  const { createServerStripe } = nuxt
  const blocked = { type: 'StripeInvalidRequestError', code: 'NUXT_STRIPE_E005' }

  function create(account?: string): Stripe {
    if (type === 'fetch') {
      vi.spyOn(Stripe, 'createNodeHttpClient').mockImplementation(() => {
        throw new Error('not available in non-Node environments')
      })
    }
    const stripe = account ? createServerStripe({ stripeAccount: account }) : createServerStripe()
    expect(stripe.getApiField('httpClient').getClientName()).toBe(type)
    return stripe
  }

  describe('of a client for acct_1', () => {
    it.each([
      undefined,
      ...[undefined, null, '', 'acct_1'].map(stripeAccount => ({ stripeAccount })),
      { maxNetworkRetries: 1 },
    ])('run on acct_1 with the options %j', async (options) => {
      await create('acct_1').customers.create({ name: 'A' }, options as Stripe.RequestOptions)
      expect(accountsOfRequests()).toEqual(['acct_1'])
    })

    it.each([
      { stripeAccount: 'acct_2' },
      { stripeContext: 'acct_2' },
      { stripeAccount: 'acct_2', maxNetworkRetries: 2 },
    ])('are blocked with the options %j', async (options) => {
      const stripe = create('acct_1')
      await expect(stripe.customers.create({ name: 'A' }, options as Stripe.RequestOptions)).rejects.toMatchObject(blocked)
      await expect(stripe.customers.list({}, options as Stripe.RequestOptions).autoPagingToArray({ limit: 10 })).rejects.toMatchObject(blocked)
      expect(api.requests).toEqual([])
    })

    it.each<Record<string, string>>([
      { 'Stripe-Account': 'acct_2' },
      { 'STRIPE-account': 'acct_2' },
      { 'stripe-account': '' },
      { 'stripe-context': 'acct_2' },
      { 'stripe-account': 'acct_1', 'stripe-context': 'acct_1' },
    ])('are blocked with the headers %j', async (additionalHeaders) => {
      const stripe = create('acct_1')
      await expect(stripe.rawRequest('POST', '/v1/customers', { name: 'A' }, { additionalHeaders })).rejects.toMatchObject(blocked)
      expect(api.requests).toEqual([])
    })

    it('are blocked with options in the place of the parameters', async () => {
      const stripe = create('acct_1')
      for (const options of [{ stripeAccount: 'acct_2' }, { stripeContext: 'acct_2' }]) {
        await expect(stripe.customers.retrieve('cus_1', options as never)).rejects.toMatchObject(blocked)
        await expect(stripe.paymentIntents.capture('pi_1', options as never)).rejects.toMatchObject(blocked)
      }
      expect(api.requests).toEqual([])
    })

    it('stay on acct_1 on every page, in raw requests and in version 2 of the API', async () => {
      api.reply = ({ url }) => ({
        body: url.startsWith('/v1/customers')
          ? { object: 'list', data: [{ id: `cus_${api.requests.length}` }], has_more: api.requests.length < 3, url: '/v1/customers' }
          : { data: [], next_page_url: null },
      })
      const stripe = create('acct_1')

      expect(await stripe.customers.list({ limit: 1 }).autoPagingToArray({ limit: 10 })).toHaveLength(3)
      await stripe.rawRequest('GET', '/v1/customers')
      await stripe.v2.core.events.list({ object_id: 'pi_1' } as never)
      expect(accountsOfRequests()).toEqual(['acct_1', 'acct_1', 'acct_1', 'acct_1', 'acct_1'])

      await expect(stripe.v2.core.events.retrieve('evt_1', {}, { stripeContext: 'acct_2' })).rejects.toMatchObject(blocked)
      expect(api.requests).toHaveLength(5)
    })

    it.skipIf(!('withStripeContext' in Stripe.prototype))('are blocked after withStripeContext()', async () => {
      const other = create('acct_1').withStripeContext('acct_2' as never)
      await expect(other.balance.retrieve()).rejects.toMatchObject(blocked)
      expect(api.requests).toEqual([])
    })
  })

  describe('of the platform client', () => {
    // Up to stripe 21 this is a request option, later versions send it as a parameter
    it('never run on the platform when an account is in the place of the parameters', async () => {
      const stripe = create()
      for (const call of [
        () => stripe.customers.retrieve('cus_1', { stripeAccount: 'acct_2' } as never),
        () => stripe.paymentIntents.capture('pi_1', { stripeAccount: 'acct_2' } as never),
        () => stripe.rawRequest('GET', '/v1/customers?limit=1&stripeContext[a]=acct_2'),
      ]) {
        await call().catch(error => expect(error).toMatchObject(blocked))
      }
      expect(accountsOfRequests()).toEqual(readsOptions ? ['acct_2', 'acct_2'] : [])
    })

    // Up to version 21 it is removed from the parameters of a raw request without a trace
    it.skipIf(readsOptions)('are blocked with an account in a JSON body', async () => {
      await expect(create().rawRequest('POST', '/v2/core/accounts', { stripeAccount: 'acct_2' })).rejects.toMatchObject(blocked)
      expect(api.requests).toEqual([])
    })

    it('may contain the name in metadata and values', async () => {
      const stripe = create()
      await stripe.customers.create({ name: 'stripeAccount=acct_2&stripeAccount=acct_2', metadata: { stripeAccount: 'acct_2' } })
      await stripe.rawRequest('POST', '/v2/core/accounts', { url: 'https://shop.example/?stripeAccount=acct_2', metadata: { stripeAccount: 'acct_2' } })
      expect(accountsOfRequests()).toEqual([undefined, undefined])
    })
  })

  // `fetchRelatedObject()` takes the path from the event. Later versions of the SDK check it as well
  it('are never sent to another host', async () => {
    const other = await startStripeServer()
    const host = `127.0.0.1:${other.options.port}`
    const stripe = create()
    const client = stripe.getApiField('httpClient')

    for (const path of [`//${host}/x`, `http://${host}/x`, `/\\${host}/x`, `/\t/${host}/x`, `@${host}/x`, `.${host}/x`, '']) {
      await expect(stripe.rawRequest('GET', path)).rejects.toThrowError()
      const response = await client.makeRequest('127.0.0.1', String(api.options.port), path, 'GET', {}, '', 'http', 1000)
      expect(response.getStatusCode()).toBe(400)
      expect(await response.toJSON()).toMatchObject({ error: { code: 'NUXT_STRIPE_E019' } })
    }
    expect(api.requests).toEqual([])
    expect(other.requests).toEqual([])
    await other.close()
  })

  it('may be sent to an IPv6 address', async () => {
    setConfig({ secretKey, options: { ...api.options, host: '::1' } })
    // Nobody listens there. A blocked request has an answer
    const headers = { Authorization: `Bearer ${secretKey}` }
    await expect(create().getApiField('httpClient').makeRequest('::1', '1', '/v1/balance', 'GET', headers, '', 'http', 1000)).rejects.toThrowError()
  })

  // Up to stripe 21, these names are also read in the place of the parameters.
  // Later versions have no `host` for a single request
  describe.each([undefined, 'acct_1'])('with input of a visitor as request options (client of %s)', (account) => {
    const sentElsewhere = () => api.requests.filter(({ headers }) =>
      headers.host !== `127.0.0.1:${api.options.port}` || headers.authorization !== `Bearer ${secretKey}`)

    async function attempt(calls: (() => PromiseLike<unknown>)[], code: string) {
      const errors: unknown[] = []
      for (const call of calls) await Promise.resolve().then(call).catch(error => errors.push(error))
      for (const error of errors) expect(error).toMatchObject({ code })
      expect(sentElsewhere()).toEqual([])
      return errors.length
    }

    // These names are this machine too: without the check, the request arrives here with the secret key
    it.each(['localhost', '127.1', 'api.stripe.com.localhost', 'localhost/.stripe.com', 'localhost#.stripe.com'])('never send the secret key to the host %j', async (host) => {
      const stripe = create(account)
      const blockedCalls = await attempt([
        () => stripe.customers.create({ name: 'A' }, { host } as never),
        () => stripe.customers.list({}, { host } as never),
        () => stripe.customers.list({ host } as never),
        () => stripe.customers.retrieve('cus_1', { host } as never),
        () => stripe.customers.create({ host } as never),
      ], 'NUXT_STRIPE_E019')

      if (readsOptions) {
        expect(blockedCalls).toBe(5)
        expect(api.requests).toEqual([])
      }
    })

    it('never use another secret key', async () => {
      const stripe = create(account)
      const apiKey = 'sk_test_of_a_visitor'
      await expect(stripe.customers.create({ name: 'A' }, { apiKey })).rejects.toMatchObject(blocked)
      await expect(stripe.rawRequest('GET', '/v1/customers', {}, { apiKey })).rejects.toMatchObject(blocked)
      expect(api.requests).toEqual([])

      const blockedCalls = await attempt([
        () => stripe.customers.list({ apiKey } as never),
        () => stripe.customers.retrieve('cus_1', { apiKey } as never),
        () => stripe.rawRequest('GET', '/v1/customers', {}, { additionalHeaders: { Authorization: `Bearer ${apiKey}` } }),
        () => stripe.rawRequest('GET', '/v1/customers', {}, { additionalHeaders: { authorization: `Bearer ${apiKey}` } }),
      ], blocked.code)
      if (readsOptions) expect(blockedCalls).toBeGreaterThanOrEqual(2)
    })
  })

  // Without a configured host the SDK chooses it. Both clients are replaced: nothing is sent
  it('may be sent to the hosts of Stripe only', async () => {
    const hosts: string[] = []
    const answer = { getStatusCode: () => 200, getHeaders: () => ({}), getRawResponse: () => ({}), toStream: () => null, toJSON: async () => ({ id: 'obj_1' }) }
    const inner = { getClientName: () => 'stub', makeRequest: async (host: string) => (hosts.push(host), answer) }
    vi.spyOn(Stripe, 'createNodeHttpClient').mockImplementation(() => inner as never)
    vi.spyOn(Stripe, 'createFetchHttpClient').mockImplementation(() => inner as never)
    setConfig({ secretKey, options: { maxNetworkRetries: 0 } })

    const stripe = createServerStripe()
    const client = stripe.getApiField('httpClient')
    expect(client.getClientName()).toBe('stub')
    const send = (host: string) => client.makeRequest(host, '443', '/v1/balance', 'GET', { Authorization: `Bearer ${secretKey}` }, '', 'https', 1000)

    await stripe.balance.retrieve()
    await stripe.oauth.token({ grant_type: 'authorization_code', code: 'ac_1' })
    expect((await send('files.stripe.com')).getStatusCode()).toBe(200)
    expect(hosts).toEqual(['api.stripe.com', 'connect.stripe.com', 'files.stripe.com'])

    for (const host of ['stripe.com', 'stripe.com.example', 'examplestripe.com', 'api.stripe.com.example', 'example.com/.stripe.com', 'example.com#.stripe.com', 'api.stripe.com:443@example.com', '127.0.0.1', '']) {
      const response = await send(host)
      expect(response.getStatusCode()).toBe(400)
      expect(await response.toJSON()).toMatchObject({ error: { code: 'NUXT_STRIPE_E019' } })
    }
    expect(hosts).toHaveLength(3)
  })
})
