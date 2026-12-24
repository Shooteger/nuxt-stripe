import { afterEach, describe, expect, it, vi } from 'vitest'
import Stripe from 'stripe'
import { createMemoryStripeEventStore, createStripeMock, mockStripeEvent, signStripeEvent, type StripeMock } from '../../src/test-utils'
import { runEventStoreSuite } from '../utils/event-store-suite'

const secret = 'whsec_test'
const stripe = new Stripe('sk_test_123')

describe('signStripeEvent', () => {
  it('makes a signature that the SDK accepts', async () => {
    const { body, headers } = await signStripeEvent(mockStripeEvent('charge.succeeded', { object: { description: 'Größe 42 €' } }), secret)

    const event = await stripe.webhooks.constructEventAsync(body, headers['stripe-signature']!, secret)

    expect(event).toMatchObject({ type: 'charge.succeeded', data: { object: { description: 'Größe 42 €' } } })
  })

  it('makes a signature that fails for another body, secret or an old timestamp', async () => {
    const { body, headers } = await signStripeEvent('{"id":"evt_1"}', secret)
    const verify = (body: string, header: string, key = secret) => stripe.webhooks.signature!.verifyHeaderAsync(body, header, key, 300)
    const signature = headers['stripe-signature']!
    await expect(verify(body, signature)).resolves.toBe(true)

    await expect(verify('{"id":"evt_2"}', signature)).rejects.toThrow()
    await expect(verify(body, signature, 'whsec_other')).rejects.toThrow()
    const old = await signStripeEvent(body, secret, { timestamp: Math.floor(Date.now() / 1000) - 301 })
    await expect(verify(body, old.headers['stripe-signature']!)).rejects.toThrow(/tolerance/)
  })

  it.each(['', ' '])('refuses the blank secret "%s"', async (blank) => {
    await expect(signStripeEvent({}, blank)).rejects.toThrow('signing secret')
  })
})

describe('mockStripeEvent', () => {
  it('makes a snapshot event of a connected account', () => {
    const event = mockStripeEvent('customer.subscription.updated', {
      account: 'acct_1',
      object: { id: 'sub_1', status: 'active' },
      previousAttributes: { status: 'trialing' },
    })

    expect(event).toMatchObject({
      id: expect.stringMatching(/^evt_\w{1,250}$/),
      object: 'event',
      account: 'acct_1',
      livemode: false,
      data: { object: { id: 'sub_1', object: 'subscription', status: 'active' }, previous_attributes: { status: 'trialing' } },
    })
  })

  it.each([
    ['payment_intent.succeeded', 'payment_intent'],
    ['checkout.session.completed', 'checkout.session'],
    ['charge.dispute.created', 'dispute'],
    ['issuing_card.created', 'issuing.card'],
  ] as const)('names the object of %s %s', (type, object) => {
    expect(mockStripeEvent(type).data.object.object).toBe(object)
  })

  it('uses the account as the object of account.updated', () => {
    expect(mockStripeEvent('account.updated', { account: 'acct_1' }).data.object.id).toBe('acct_1')
  })

  // Added in stripe 22.0.2
  it.skipIf(!('parseEventNotificationAsync' in Stripe.prototype))('makes a thin event that the SDK can parse', async () => {
    const related = { id: 'acct_1', type: 'v2.core.account', url: '/v2/core/accounts/acct_1' }
    const { body, headers } = await signStripeEvent(mockStripeEvent('v2.core.account[requirements].updated', { object: related }), secret)
    const parsed = await stripe.parseEventNotificationAsync(body, headers['stripe-signature']!, secret)
    expect(parsed).toMatchObject({ object: 'v2.core.event', livemode: false, related_object: related })

    const tenant = await signStripeEvent(mockStripeEvent('v1.charge.succeeded', { account: 'acct_2' }), secret)
    const event = await stripe.parseEventNotificationAsync(tenant.body, tenant.headers['stripe-signature']!, secret)
    expect(String(event.context)).toBe('acct_2')
  })
})

describe('createStripeMock', () => {
  let mock: StripeMock
  afterEach(() => mock.close())
  const connect = async () => new Stripe('sk_test_123', (mock = await createStripeMock()).options)

  it('records what the SDK sends and answers with the route', async () => {
    const stripe = await connect()
    mock.on('POST /v1/checkout/sessions', ({ params }) => ({ body: { id: 'cs_1', object: 'checkout.session', mode: params.mode } }))

    const session = await stripe.checkout.sessions.create(
      { mode: 'payment', line_items: [{ price: 'price_1', quantity: 2 }], metadata: { order: 'a&b=ü' } },
      { stripeAccount: 'acct_1', idempotencyKey: 'order-1' },
    )

    expect(session).toMatchObject({ id: 'cs_1', mode: 'payment' })
    expect(mock.calls).toEqual([{
      method: 'POST',
      path: '/v1/checkout/sessions',
      params: { mode: 'payment', line_items: { 0: { price: 'price_1', quantity: '2' } }, metadata: { order: 'a&b=ü' } },
      account: 'acct_1',
      idempotencyKey: 'order-1',
    }])
  })

  it('never stores the key', async () => {
    const stripe = await connect()
    await stripe.customers.create({ name: 'Ada' })

    expect(JSON.stringify(mock.calls)).not.toContain('sk_test_123')
  })

  it('matches one segment with :name, and the last route wins', async () => {
    const stripe = await connect()
    mock.on('GET /v1/customers/:id', ({ path }) => ({ body: { id: path.split('/').pop(), name: 'first' } }))
    mock.on('GET /v1/customers/cus_2', () => ({ body: { id: 'cus_2', name: 'second' } }))

    expect(await stripe.customers.retrieve('cus_1')).toMatchObject({ id: 'cus_1', name: 'first' })
    expect(await stripe.customers.retrieve('cus_2')).toMatchObject({ name: 'second' })
    await expect(stripe.customers.retrieveSource('cus_1', 'card_1')).rejects.toMatchObject({ code: 'resource_missing' })
  })

  it('answers unknown routes: an object for POST, 404 for the rest', async () => {
    const stripe = await connect()

    expect(await stripe.paymentIntents.confirm('pi_1')).toMatchObject({ id: 'pi_1', object: 'payment_intent' })
    expect(await stripe.checkout.sessions.create({})).toMatchObject({ id: expect.any(String), object: 'checkout.session' })
    expect(await stripe.accounts.createPerson('acct_1', {})).toMatchObject({ id: expect.not.stringContaining('acct_1'), object: 'person' })
    expect(await stripe.rawRequest('POST', '/v2/core/accounts', { contact_email: 'a@example.com' })).toMatchObject({ object: 'v2.core.account' })
    expect(mock.calls.at(-1)!.params).toEqual({ contact_email: 'a@example.com' })
    await expect(stripe.customers.retrieve('cus_1')).rejects.toMatchObject({ type: 'StripeInvalidRequestError', statusCode: 404 })
  })

  it('passes on error answers and reports a failing route', async () => {
    const stripe = await connect()
    mock.on('POST /v1/payment_intents', () => ({ status: 402, body: { error: { type: 'card_error', code: 'card_declined', message: 'Declined' } } }))
    mock.on('POST /v1/refunds', () => {
      throw new Error('test bug')
    })

    await expect(stripe.paymentIntents.create({ amount: 1, currency: 'eur' })).rejects.toMatchObject({ type: 'StripeCardError', code: 'card_declined' })
    await expect(stripe.refunds.create({ charge: 'ch_1' })).rejects.toThrow('test bug')
  })

  it('keeps __proto__ in a parameter name inside the parameters', async () => {
    await connect()
    await fetch(`${mock.url}/v1/customers?b[__proto__][polluted]=1`, {
      method: 'POST',
      body: new URLSearchParams({ 'a[__proto__][polluted]': '1', '__proto__[polluted]': '1', 'c': '1', 'c[d]': '2' }),
    })
    await fetch(`${mock.url}/v2/core/accounts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":{"__proto__":{"polluted":1}}}' })

    expect(mock.calls).toHaveLength(2)
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
    expect((mock.calls[1]!.params.a as { polluted?: unknown }).polluted).toBeUndefined()
  })

  it('refuses a route without a method, and forgets everything on reset', async () => {
    const stripe = await connect()
    expect(() => mock.on('/v1/customers', () => ({ body: {} }))).toThrow('POST /v1/customers')

    mock.on('GET /v1/customers/:id', () => ({ body: {} }))
    await stripe.customers.retrieve('cus_1')
    mock.reset()

    expect(mock.calls).toEqual([])
    await expect(stripe.customers.retrieve('cus_1')).rejects.toMatchObject({ statusCode: 404 })
  })

  it('listens on the loopback address only', async () => {
    await connect()
    expect(mock.url).toBe(`http://127.0.0.1:${mock.options.port}`)
    await expect(createStripeMock({ port: mock.options.port })).rejects.toMatchObject({ code: 'EADDRINUSE' })
  })
})

runEventStoreSuite('createMemoryStripeEventStore', leaseSeconds => createMemoryStripeEventStore({ leaseSeconds }))

it('createMemoryStripeEventStore warns once in production', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  createMemoryStripeEventStore()
  expect(warn).not.toHaveBeenCalled()

  vi.stubEnv('NODE_ENV', 'production')
  createMemoryStripeEventStore()
  createMemoryStripeEventStore()

  expect(warn).toHaveBeenCalledTimes(1)
  vi.unstubAllEnvs()
  warn.mockRestore()
})
