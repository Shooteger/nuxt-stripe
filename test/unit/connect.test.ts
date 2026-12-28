import { createError, isError } from 'h3'
import Stripe from 'stripe'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerAdapter } from '../../src/runtime/server/adapter'
import { platformClient } from '../../src/runtime/server/client'
import { handleStripeAccountSession, onboardingLink } from '../../src/runtime/server/connect'
import type { StripeAccountSessionOptions } from '../../src/runtime/server/connect'
import { startStripeServer } from '../utils/stripeServer'

vi.mock('../../src/runtime/server/client', async original => ({
  ...await original<typeof import('../../src/runtime/server/client')>(),
  platformClient: vi.fn(),
}))

const accountLinks = { create: vi.fn() }
const accountSessions = { create: vi.fn() }
const log = vi.spyOn(console, 'error')

let secretKey: string
let method: string

const adapter = {
  config: () => ({ stripe: { secretKey } }),
  method: () => method,
  isHttpError: isError,
} as unknown as ServerAdapter

const event = { context: { account: 'acct_own', role: 'viewer' } }

beforeEach(() => {
  secretKey = 'sk_live_unit'
  method = 'POST'
  accountLinks.create.mockReset().mockResolvedValue({ url: 'https://connect.example/1', expires_at: 1_800_000_000 })
  accountSessions.create.mockReset().mockResolvedValue({ client_secret: 'accs_secret__1' })
  log.mockReset()
  vi.mocked(platformClient).mockReturnValue({ accountLinks, accountSessions } as unknown as Stripe)
})

describe('createStripeOnboardingLink', () => {
  const urls = { returnUrl: 'https://shop.example/done?a=1', refreshUrl: 'https://shop.example/refresh' }

  it('creates an onboarding link', async () => {
    const collectionOptions = { fields: 'eventually_due' as const }

    expect(await onboardingLink(adapter, event, { account: 'acct_1', ...urls, collectionOptions }))
      .toEqual({ url: 'https://connect.example/1', expiresAt: new Date('2027-01-15T08:00:00Z') })
    expect(accountLinks.create).toHaveBeenCalledExactlyOnceWith({
      type: 'account_onboarding',
      account: 'acct_1',
      return_url: urls.returnUrl,
      refresh_url: urls.refreshUrl,
      collection_options: collectionOptions,
    })
  })

  it.each([undefined, '', 'acct_', 'cus_1', ['acct_1']])('refuses the account %j', async (account) => {
    await expect(onboardingLink(adapter, event, { account: account as string, ...urls })).rejects.toMatchObject({ code: 'NUXT_STRIPE_E004' })
    expect(accountLinks.create).not.toHaveBeenCalled()
  })

  it.each([
    '/done',
    '//shop.example/done',
    'https:shop.example',
    'https://',
    'https://shop.example@evil.example',
    'https://:password@shop.example',
    'http://shop.example/done',
    'javascript:alert(1)',
    undefined,
  ])('refuses the URL %s', async (url) => {
    for (const name of ['returnUrl', 'refreshUrl']) {
      await expect(onboardingLink(adapter, event, { account: 'acct_1', ...urls, [name]: url }))
        .rejects.toMatchObject({ code: 'NUXT_STRIPE_E020', message: expect.stringContaining(name) })
    }
    expect(accountLinks.create).not.toHaveBeenCalled()
  })

  it('accepts http without a live key, for local development', async () => {
    secretKey = 'sk_test_unit'
    await onboardingLink(adapter, event, { account: 'acct_1', ...urls, returnUrl: 'http://localhost:3000/done' })

    expect(accountLinks.create).toHaveBeenCalledWith(expect.objectContaining({ return_url: 'http://localhost:3000/done' }))
  })
})

describe('defineStripeAccountSession', () => {
  const components = { payments: { enabled: true } }

  async function call(options: Partial<StripeAccountSessionOptions<typeof event>> = {}) {
    const response = await handleStripeAccountSession(adapter as ServerAdapter<typeof event>, { authorize: () => 'acct_own', components, ...options }, event)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const text = await response.text()
    return { status: response.status, body: text && JSON.parse(text) }
  }

  it('answers with the client secret for the account of the caller', async () => {
    expect(await call({ authorize: async e => e.context.account })).toEqual({ status: 200, body: { clientSecret: 'accs_secret__1' } })
    expect(accountSessions.create).toHaveBeenCalledExactlyOnceWith({ account: 'acct_own', components })
  })

  it('only accepts POST', async () => {
    method = 'GET'
    const authorize = vi.fn()

    expect(await call({ authorize })).toEqual({ status: 405, body: '' })
    expect(authorize).not.toHaveBeenCalled()
  })

  it.each([undefined, null, '', 'user_1'])('answers 403 when authorize returns %j', async (account) => {
    expect(await call({ authorize: () => account as string })).toEqual({ status: 403, body: { code: 'NUXT_STRIPE_E021' } })
    expect(accountSessions.create).not.toHaveBeenCalled()
  })

  it('gives each role its own components', async () => {
    const byRole: StripeAccountSessionOptions<typeof event>['components'] = ({ context }, account) =>
      ({ payments: { enabled: true, features: { refund_management: context.role === 'owner' && account === 'acct_own' } } })
    await call({ components: byRole })
    event.context.role = 'owner'
    await call({ components: byRole })

    expect(accountSessions.create.mock.calls.map(([params]) => params.components.payments.features.refund_management)).toEqual([false, true])
  })

  describe.each(['authorize', 'components'])('an error in %s', (name) => {
    it('is passed on when it is an HTTP error', async () => {
      const error = createError({ statusCode: 401, message: 'Log in first' })

      await expect(call({ [name]: () => Promise.reject(error) })).rejects.toBe(error)
    })

    it.each([
      ['a plain error', new Error('db down, sk_live_LEAK')],
      ['a Stripe error', Stripe.errors.StripeError.generate({ type: 'invalid_request_error', statusCode: 404, message: 'No such customer' } as never)],
    ])('is a 500 when it is %s', async (_name, error) => {
      expect(await call({ [name]: () => Promise.reject(error) })).toEqual({ status: 500, body: { code: 'NUXT_STRIPE_E024' } })
      expect(accountSessions.create).not.toHaveBeenCalled()
      expect(log.mock.calls.join()).toContain(error.message.split(',')[0])
      expect(log.mock.calls.join()).not.toContain('LEAK')
    })
  })

  describe('with a wrong API key', async () => {
    const api = await startStripeServer()
    api.reply = () => ({ status: 401, body: { error: { type: 'invalid_request_error', message: 'Invalid API Key provided' } } })
    afterAll(() => api.close())

    it('answers 502, not the 401 of Stripe', async () => {
      vi.mocked(platformClient).mockReturnValue(new Stripe('sk_test_unit', api.options))

      expect(await call()).toEqual({ status: 502, body: { code: 'NUXT_STRIPE_E023' } })
      expect(log.mock.calls.join()).toContain('Invalid API Key provided')
    })
  })
})
