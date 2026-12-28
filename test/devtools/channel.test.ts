import { BroadcastChannel } from 'node:worker_threads'
import Stripe from 'stripe'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerAdapter } from '../../src/runtime/server/adapter'
import type { DevtoolsSink } from '../../src/runtime/server/core'
import { setupDevtoolsChannel } from '../../src/runtime/server/devtools'
import type { StripeDevtoolsMessage } from '../../src/runtime/server/devtools'
import { startStripeServer } from '../utils/stripeServer'

const TEST_KEY = 'sk_test_abcdefghijklmnopqrstuvwx'
const SECRETS = { platform: 'whsec_platform_secret', connect: 'whsec_connect_secret', empty: '' }
const EVENT = '{"id":"evt_1","object":"event","livemode":false}'
// stripe 20.0.0 has no v2 accounts
const hasV2Accounts = !!new Stripe(TEST_KEY).v2?.core?.accounts

let channel: BroadcastChannel
const messages: StripeDevtoolsMessage[] = []
const sink = () => (globalThis as Record<symbol, unknown>)[Symbol.for('@shooteger/nuxt-stripe:devtools')] as DevtoolsSink | undefined
const api = await startStripeServer()

const startServer = (secretKey: string, webhookSecrets: Record<string, string> = SECRETS) =>
  setupDevtoolsChannel({ config: () => ({ stripe: { secretKey, webhookSecrets, options: api.options }, public: {} }), callHookSync: () => {}, callHook: async () => {} } as unknown as ServerAdapter)

async function start(...args: Parameters<typeof startServer>) {
  const name = `test:${Math.random()}`
  vi.stubEnv('__NUXT_STRIPE_DEVTOOLS__', name)
  messages.length = 0
  channel = new BroadcastChannel(name)
  channel.onmessage = event => messages.push((event as { data: StripeDevtoolsMessage }).data)
  await startServer(...args)
}

async function receive<K extends StripeDevtoolsMessage['kind']>(kind: K) {
  return vi.waitFor(() => {
    const message = messages.find(message => message.kind === kind)
    if (!message) throw new Error(`No ${kind} message`)
    return message as Extract<StripeDevtoolsMessage, { kind: K }>
  })
}

async function sign(body: string, source?: string) {
  channel.postMessage({ v: 1, kind: 'sign', id: '1', body, source })
  return (await receive('signed')).headers
}

async function ask(question: object) {
  channel.postMessage({ v: 1, id: '1', ...question })
  return receive('answer')
}

beforeEach(() => api.reset())
afterAll(() => api.close())
afterEach(() => {
  channel?.close()
  vi.unstubAllEnvs()
  Reflect.deleteProperty(globalThis, Symbol.for('@shooteger/nuxt-stripe:devtools'))
})

describe('setupDevtoolsChannel', () => {
  it('does nothing without the DevTools', async () => {
    vi.stubEnv('__NUXT_STRIPE_DEVTOOLS__', undefined)
    await setupDevtoolsChannel({} as ServerAdapter)

    expect(sink()).toBeUndefined()
  })

  it('reports the config without a key or a secret', async () => {
    await start(TEST_KEY)
    const config = await receive('config')

    expect(config).toMatchObject({ mode: 'test', secretNames: ['platform', 'connect'], maskedKeys: { secret: 'sk_test_…uvwx' } })
    expect(JSON.stringify(config)).not.toMatch(/abcdef|_secret/)
  })

  it('signs with every secret, or only with the one that was used before', async () => {
    await start(TEST_KEY)
    const all = (await sign(EVENT))!['stripe-signature']!
    messages.length = 0
    const one = (await sign(EVENT, 'connect'))!['stripe-signature']!

    expect(Stripe.webhooks.constructEvent(EVENT, all, SECRETS.platform).id).toBe('evt_1')
    expect(Stripe.webhooks.constructEvent(EVENT, all, SECRETS.connect).id).toBe('evt_1')
    expect(Stripe.webhooks.constructEvent(EVENT, one, SECRETS.connect).id).toBe('evt_1')
    expect(() => Stripe.webhooks.constructEvent(EVENT, one, SECRETS.platform)).toThrow('signature')
  })

  it.each([
    ['a live key', 'sk_live_abcdefghijklmnopqrstuvwx', EVENT],
    ['a restricted live key', 'rk_live_abcdefghijklmnopqrstuvwx', EVENT],
    ['a key in an unknown format', 'mk_1234', EVENT],
    ['no key', '', EVENT],
    ['a live event', TEST_KEY, '{"id":"evt_1","livemode":true}'],
    ['an event without a mode', TEST_KEY, '{"id":"evt_1"}'],
    ['no JSON', TEST_KEY, 'x'],
  ])('refuses to sign with %s', async (_, key, body) => {
    await start(key)

    expect(await sign(body)).toBeUndefined()
  })

  it.each([
    ['an invalid delivery', TEST_KEY, 'invalid'],
    ['a live key', 'sk_live_abcdefghijklmnopqrstuvwx', 'failed'],
  ])('keeps the body and the error text of %s in the server', async (_, key, outcome) => {
    await start(key)
    sink()!({ v: 1, kind: 'webhook', at: 1, path: '/', outcome, body: 'private', error: 'private' })

    expect(JSON.stringify(await receive('webhook'))).not.toContain('private')
  })

  it('signs with the secrets of the Stripe CLI while it runs', async () => {
    await start(TEST_KEY, {})
    channel.postMessage({ v: 1, kind: 'listen', secrets: ['whsec_cli'] })
    const header = (await sign(EVENT))!['stripe-signature']!
    expect(Stripe.webhooks.constructEvent(EVENT, header, 'whsec_cli').id).toBe('evt_1')
    expect(sink()!.listen!.secrets()).toEqual(['whsec_cli'])

    messages.length = 0
    channel.postMessage({ v: 1, kind: 'listen', secrets: [] })
    expect(await sign(EVENT)).toBeUndefined()
    expect(sink()!.listen!.secrets()).toEqual([])
  })

  it('names the endpoint that an event of the Stripe CLI would have in production', async () => {
    await start(TEST_KEY)
    const { source } = sink()!.listen!

    expect(source({}, ['connect', 'platform'])).toBe('platform')
    expect(source({ account: 'acct_1' }, ['platform', 'connect'])).toBe('connect')
    expect(source({ context: 'acct_1' }, ['platform', 'connect'])).toBe('connect')
    expect(source({ account: 'acct_1' }, ['billing'])).toBe('billing')
  })

  it.each([
    ['a live key', 'sk_live_abcdefghijklmnopqrstuvwx'],
    ['a key in an unknown format', 'mk_1234'],
  ])('gives nothing away and does not ask Stripe with %s', async (_, key) => {
    await start(key)
    channel.postMessage({ v: 1, kind: 'listen', secrets: ['whsec_cli'] })
    for (const question of [{ kind: 'key' }, { kind: 'accounts', api: 'v1' }, { kind: 'onboarding', account: 'acct_1', url: 'http://localhost/' }]) {
      messages.length = 0
      expect(await ask(question)).toEqual({ v: 1, kind: 'answer', id: '1', error: 'The server does not use a test key.' })
    }

    expect(sink()!.listen!.secrets()).toEqual([])
    expect(api.requests).toEqual([])
  })

  it('reads accounts without personal data', async () => {
    api.reply = () => ({ body: { object: 'list', data: [{
      id: 'acct_1', object: 'account', email: 'jane@example.com', business_profile: { name: 'private' }, individual: { first_name: 'private' },
      charges_enabled: true, payouts_enabled: false, capabilities: {},
      requirements: { past_due: ['person_1Jane.verification.document', 'person_2.verification.document'], currently_due: ['external_account', 'write to jane@example.com'], current_deadline: 1_800_000_000 },
    }] } })
    await start(TEST_KEY)

    expect(await ask({ kind: 'accounts', api: 'v1' })).toMatchObject({ accounts: [{
      id: 'acct_1',
      api: 'v1',
      state: { status: 'restricted', charges: true, payouts: false, requirements: ['person.verification.document', 'external_account', 'other'], deadline: 1_800_000_000_000 },
    }] })
    expect(JSON.stringify(messages)).not.toMatch(/jane|private/i)
    // The request is in the list, but as one of the DevTools
    expect(await receive('request')).toMatchObject({ path: '/v1/accounts', devtools: true })
  })

  it.skipIf(!hasV2Accounts)('reads a v2 account with the fields that its state needs', async () => {
    api.reply = () => ({ body: {
      id: 'acct_2', object: 'v2.core.account', contact_email: 'jane@example.com', requirements: { entries: [] },
      configuration: { merchant: null, recipient: { capabilities: { stripe_balance: { stripe_transfers: { status: 'active' }, payouts: { status: 'active' } } } } },
    } })
    await start(TEST_KEY)

    expect((await ask({ kind: 'accounts', api: 'v2', account: 'acct_2' })).accounts).toEqual([
      { id: 'acct_2', api: 'v2', state: { status: 'verified', charges: false, payouts: true, requirements: [], deadline: undefined } },
    ])
    expect(decodeURIComponent(api.requests[0]!.url)).toMatch(/^\/v2\/core\/accounts\/acct_2\?include\[0\]=requirements&/)
  })

  it('returns the error of Stripe without the key', async () => {
    api.reply = () => ({ status: 401, body: { error: { type: 'invalid_request_error', message: `Invalid API Key provided: ${TEST_KEY}` } } })
    await start(TEST_KEY)
    const { error } = await ask({ kind: 'accounts', api: 'v1' })

    expect(error).toContain('Invalid API Key provided')
    expect(error).not.toContain('abcdef')
  })

  it('signs a stored event only with the secret it came with, also while the Stripe CLI runs', async () => {
    await start(TEST_KEY)
    channel.postMessage({ v: 1, kind: 'listen', secrets: ['whsec_cli'] })
    const header = (await sign(EVENT, 'connect'))!['stripe-signature']!

    expect(Stripe.webhooks.constructEvent(EVENT, header, SECRETS.connect).id).toBe('evt_1')
    expect(() => Stripe.webhooks.constructEvent(EVENT, header, 'whsec_cli')).toThrow('signature')
  })

  it.skipIf(!hasV2Accounts)('explains a v2 account that is only a customer', async () => {
    api.reply = () => ({ body: { id: 'acct_2', object: 'v2.core.account', requirements: null, configuration: { merchant: null, recipient: null } } })
    await start(TEST_KEY)

    expect((await ask({ kind: 'accounts', api: 'v2', account: 'acct_2' })).error).toContain('probably a customer')
  })

  // Nuxt 5 starts a new server in the same process after a change of its code
  describe('after a new start in the same process', () => {
    it('asks Stripe once for a click', async () => {
      await start(TEST_KEY)
      await startServer(TEST_KEY)
      await startServer(TEST_KEY)
      await ask({ kind: 'accounts', api: 'v1' })
      // Time for the others, which would answer too
      await new Promise(resolve => setTimeout(resolve, 200))

      expect(messages.filter(({ kind }) => kind === 'answer')).toHaveLength(1)
      expect(api.requests).toHaveLength(1)
    })

    it('says nothing when it was replaced while it waited for Stripe', async () => {
      await start(TEST_KEY)
      api.reply = () => {
        sink()!.close!()
        return { body: { object: 'list', data: [] } }
      }
      channel.postMessage({ v: 1, id: '1', kind: 'accounts', api: 'v1' })
      await vi.waitFor(() => expect(api.requests).toHaveLength(1))
      await new Promise(resolve => setTimeout(resolve, 100))

      // An error of the closed channel would end the test run
      expect(messages.map(({ kind }) => kind)).not.toContain('answer')
    })

    it('does not take a message of a server for a question', async () => {
      await start(TEST_KEY)
      channel.postMessage(await receive('config'))
      channel.postMessage({ v: 1, kind: 'answer', id: '1' })
      await sign(EVENT)

      expect(messages.map(({ kind }) => kind)).not.toContain('answer')
    })
  })
})
