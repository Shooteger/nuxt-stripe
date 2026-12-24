import { BroadcastChannel } from 'node:worker_threads'
import Stripe from 'stripe'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServerAdapter } from '../../src/runtime/server/adapter'
import { setupDevtoolsChannel } from '../../src/runtime/server/devtools'
import type { StripeDevtoolsMessage } from '../../src/runtime/server/devtools'

const TEST_KEY = 'sk_test_abcdefghijklmnopqrstuvwx'
const SECRETS = { platform: 'whsec_platform_secret', connect: 'whsec_connect_secret', empty: '' }
const EVENT = '{"id":"evt_1","object":"event","livemode":false}'

let channel: BroadcastChannel
const messages: StripeDevtoolsMessage[] = []
const sink = () => (globalThis as Record<symbol, unknown>)[Symbol.for('@shooteger/nuxt-stripe:devtools')] as ((message: object) => void) | undefined

async function start(secretKey: string) {
  const name = `test:${Math.random()}`
  vi.stubEnv('__NUXT_STRIPE_DEVTOOLS__', name)
  messages.length = 0
  channel = new BroadcastChannel(name)
  channel.onmessage = event => messages.push((event as { data: StripeDevtoolsMessage }).data)
  await setupDevtoolsChannel({ config: () => ({ stripe: { secretKey, webhookSecrets: SECRETS }, public: {} }) } as unknown as ServerAdapter)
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
})
