import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as nitro2 from '../../src/runtime/server/legacy'
import * as nuxt from '../../src/runtime/server/services'
import type { StripeClientHook, StripeRequestHook } from '../../src/runtime/types'
import { runtime, spyOnLogs } from '../utils/serverRuntime'
import { startStripeServer } from '../utils/stripeServer'

vi.mock('nuxt/server', async original => (await import('../utils/serverRuntime')).mockNuxtServer(await original()))
vi.mock('nitropack/runtime', async () => (await import('../utils/serverRuntime')).nitropackRuntime)

const api = await startStripeServer()
afterAll(() => api.close())

let keys = 0

describe.each([
  { variant: 'nuxt/server', isNuxtOnNitro2: false, ...nuxt },
  { variant: 'nuxt/server with nitropack', isNuxtOnNitro2: true, ...nuxt },
  { variant: 'nitropack/runtime', isNuxtOnNitro2: false, ...nitro2 },
])('hooks ($variant)', ({ isNuxtOnNitro2, createServerStripe }) => {
  let logs: () => string

  beforeEach(() => {
    runtime.reset()
    runtime.isNuxtOnNitro2 = isNuxtOnNitro2
    api.reset()
    runtime.config = { stripe: { secretKey: `sk_test_hooks_${++keys}`, options: { ...api.options, maxNetworkRetries: 2 } } }
    vi.restoreAllMocks()
    logs = spyOnLogs()
  })

  describe('stripe:client', () => {
    it('is called before the client is used: once for the platform, for each client of an account', () => {
      const created: StripeClientHook[] = []
      runtime.hook('stripe:client', payload => void created.push(payload))
      const platform = createServerStripe()
      createServerStripe()
      const account = createServerStripe({ stripeAccount: 'acct_1' })
      const other = createServerStripe({ stripeAccount: 'acct_1' })

      expect(created).toEqual([
        { stripe: platform, stripeAccount: undefined },
        { stripe: account, stripeAccount: 'acct_1' },
        { stripe: other, stripeAccount: 'acct_1' },
      ])
      expect(created[0]!.stripe).toBe(platform)
    })

    it('may ask for the client itself', () => {
      runtime.hook('stripe:client', () => void createServerStripe())
      expect(createServerStripe()).toBe(createServerStripe())
    })

    // Nitro has no app yet while its files still load
    it('says what to do when the client is created at the top level of a file', () => {
      const created = vi.fn()
      runtime.hook('stripe:client', created)
      const hooksOf = vi.spyOn(runtime, 'hooksOf').mockImplementation(() => {
        throw new ReferenceError('Cannot access \'nitroApp\' before initialization')
      })
      expect(() => createServerStripe()).toThrowError(/NUXT_STRIPE_E025/)
      expect(() => createServerStripe()).toThrowError(/NUXT_STRIPE_E025/)

      // The app has caught the error. The client of a request still has to go through the hook
      hooksOf.mockRestore()
      createServerStripe()
      expect(created).toHaveBeenCalledTimes(1)
    })

    it('does not break the client when it throws or rejects', async () => {
      runtime.hook('stripe:client', ({ stripeAccount }: StripeClientHook) => {
        if (!stripeAccount) throw new Error('first')
        return Promise.reject(new Error('second'))
      })
      createServerStripe()
      createServerStripe({ stripeAccount: 'acct_1' })
      await vi.waitFor(() => expect(logs()).toMatch(/stripe:client[\s\S]*first[\s\S]*stripe:client[\s\S]*second/))
    })
  })

  describe('stripe:request', () => {
    let sent: StripeRequestHook[]

    beforeEach(() => {
      sent = []
      runtime.hook('stripe:request', payload => void sent.push(payload))
    })

    const expectSent = (requests: Partial<StripeRequestHook>[]) =>
      vi.waitFor(() => expect(sent).toEqual(requests.map(request => ({ requestId: 'req_local', elapsed: expect.any(Number), stripeAccount: undefined, ...request }))))

    it('gets the account, and the path without the query', async () => {
      await createServerStripe().customers.search({ query: 'email:"buyer@example.com"' })
      await createServerStripe({ stripeAccount: 'acct_1' }).customers.create({ email: 'buyer@example.com' })
      await createServerStripe().rawRequest('GET', '/v2/core/accounts', undefined, { stripeContext: 'acct_2' })

      await expectSent([
        { method: 'GET', path: '/v1/customers/search', status: 200 },
        { method: 'POST', path: '/v1/customers', status: 200, stripeAccount: 'acct_1' },
        { method: 'GET', path: '/v2/core/accounts', status: 200, stripeAccount: 'acct_2' },
      ])
    })

    it('gets every attempt', async () => {
      let attempt = 0
      api.reply = () => [{ status: 500, body: { error: {} } }, 'disconnect' as const, { status: 402, body: { error: { type: 'card_error' } } }][attempt++]!
      await expect(createServerStripe().balance.retrieve()).rejects.toMatchObject({ type: 'StripeCardError' })

      await expectSent([
        { method: 'GET', path: '/v1/balance', status: 500 },
        { method: 'GET', path: '/v1/balance', status: 0, requestId: undefined },
        { method: 'GET', path: '/v1/balance', status: 402 },
      ])
    })

    it('gets a blocked request once', async () => {
      await expect(createServerStripe({ stripeAccount: 'acct_1' }).balance.retrieve({}, { stripeAccount: 'acct_2' })).rejects.toThrowError(/NUXT_STRIPE_E005/)
      await expectSent([{ method: 'GET', path: '/v1/balance', status: 0, requestId: undefined, stripeAccount: 'acct_2' }])
      expect(api.requests).toEqual([])
    })

    it('does not change the request when it fails', async () => {
      runtime.hook('stripe:request', () => Promise.reject(new Error('monitoring down')))
      await expect(createServerStripe().balance.retrieve()).resolves.toMatchObject({ id: 'obj_1' })
      await vi.waitFor(() => expect(logs()).toMatch(/stripe:request[\s\S]*monitoring down/))
    })
  })
})
