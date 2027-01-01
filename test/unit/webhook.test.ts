import { createServer, request } from 'node:http'
import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import { createApp, toNodeListener } from 'h3'
import type { EventHandler } from 'h3'
import Stripe from 'stripe'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StripeEventClaim, StripeEventStore, StripeWebhookContext, StripeWebhookErrorHook, StripeWebhookHook, StripeWebhookOptions } from '../../src/runtime/types'
import * as nitro2 from '../../src/runtime/server/legacy'
import * as nuxt from '../../src/runtime/server/services'
import { webhookAccount } from '../../src/runtime/server/webhook-account'
import { runtime, spyOnLogs } from '../utils/serverRuntime'
import { startStripeServer } from '../utils/stripeServer'
import { signatureHeader, snapshotEvent, thinEvent } from '../utils/webhookEvents'

vi.mock('nuxt/server', async original => (await import('../utils/serverRuntime')).mockNuxtServer(await original()))
vi.mock('nitropack/runtime', async () => (await import('../utils/serverRuntime')).nitropackRuntime)

const PLATFORM = 'whsec_platform'
const CONNECT = 'whsec_connect'
const TYPE = 'payment_intent.succeeded'

const api = await startStripeServer()
// Every test starts two minutes later, so it sees what is logged once per minute
let now = Date.now()

// The route of the current test behind h3 and a real socket, like Nitro 2 runs it
let route: EventHandler
const h3 = createServer(toNodeListener(createApp().use(event => route(event))))
await new Promise<void>(resolve => h3.listen(0, '127.0.0.1', resolve))
const h3Url = `http://127.0.0.1:${(h3.address() as AddressInfo).port}/hook`

afterAll(async () => {
  await api.close()
  h3.close()
  h3.closeAllConnections()
})

type Options = StripeWebhookOptions
type Body = string | Uint8Array | ReadableStream<Uint8Array>

interface Answer {
  status: number
  headers: Headers
  body: unknown
}

async function toAnswer(response: Response): Promise<Answer> {
  return { status: response.status, headers: response.headers, body: await response.json() }
}

async function sendToNuxt(options: Options, init: RequestInit, path = '/hook'): Promise<Response> {
  const handler = nuxt.defineStripeWebhook(options as never) as (event: object) => Promise<Response>
  return handler({ req: new Request(`http://127.0.0.1${path}`, init), context: {} })
}

const variants = [
  {
    variant: 'nuxt/server',
    retryLater: nuxt.retryLater,
    send: sendToNuxt,
    async sendChunks(options: Options, headers: Record<string, string>, chunks: Iterator<Uint8Array>): Promise<Answer> {
      const body = new ReadableStream({
        pull(controller) {
          const { done, value } = chunks.next()
          return done ? controller.close() : controller.enqueue(value)
        },
      })
      return toAnswer(await sendToNuxt(options, { method: 'POST', headers, body, duplex: 'half' } as RequestInit))
    },
  },
  {
    variant: 'nitropack/runtime',
    retryLater: nitro2.retryLater,
    async send(options: Options, init: RequestInit, path = '/hook'): Promise<Response> {
      route = nitro2.defineStripeWebhook(options as never)
      return fetch(new URL(path, h3Url), init)
    },
    // Not `fetch`: it reports the closed connection instead of the answer
    async sendChunks(options: Options, headers: Record<string, string>, chunks: Iterator<Uint8Array>): Promise<Answer> {
      route = nitro2.defineStripeWebhook(options as never)
      const req = request(h3Url, { method: 'POST', headers }).on('error', () => {})
      const answer = new Promise<IncomingMessage>(resolve => req.on('response', resolve))
      let answered = false
      void answer.then(() => answered = true)
      req.flushHeaders()
      for (;;) {
        await new Promise(resolve => setTimeout(resolve, 5))
        if (answered) break
        req.write(chunks.next().value)
      }
      const response = await answer
      return toAnswer(new Response(await text(response), { status: response.statusCode, headers: response.headers as Record<string, string> }))
    },
  },
]

function memoryStore(overrides: Partial<StripeEventStore> = {}) {
  const claims = new Map<string, string>()
  const calls: [name: string, claim: StripeEventClaim, error?: unknown][] = []
  const store: StripeEventStore = {
    async claim(claim) {
      calls.push(['claim', claim])
      const state = claims.get(claim.key)
      if (!state) claims.set(claim.key, claim.token)
      return state ? state === 'done' ? 'done' : 'busy' : 'run'
    },
    async complete(claim) {
      calls.push(['complete', claim])
      if (claims.get(claim.key) === claim.token) claims.set(claim.key, 'done')
    },
    async release(claim, error) {
      calls.push(['release', claim, error])
      if (claims.get(claim.key) === claim.token) claims.delete(claim.key)
    },
    ...overrides,
  }
  return { store, calls, names: () => calls.map(([name]) => name) }
}

describe.each(variants)('defineStripeWebhook ($variant)', ({ send, sendChunks, retryLater }) => {
  let logs: () => string
  let hooks: [name: string, payload: StripeWebhookHook | StripeWebhookErrorHook][]

  function setConfig(stripe: Record<string, unknown> = {}) {
    runtime.config = { stripe: { secretKey: 'sk_test_webhook', options: api.options, webhookSecrets: { platform: PLATFORM, connect: '' }, ...stripe } }
  }

  beforeEach(() => {
    now += 120_000
    vi.useFakeTimers({ toFake: ['Date'], now })
    runtime.reset()
    api.reset()
    setConfig()
    logs = spyOnLogs()
    hooks = []
    for (const name of ['stripe:webhook', 'stripe:webhook:error']) {
      runtime.hook(name, payload => void hooks.push([name, payload]))
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  async function post(options: Options, body: Body, headers: Record<string, string> = {}, path?: string): Promise<Answer> {
    return toAnswer(await send(options, { method: 'POST', body, headers, duplex: 'half' } as RequestInit, path))
  }

  function deliver(options: Options, event: object | string = snapshotEvent(), { secret = PLATFORM, timestamp, path }: { secret?: string, timestamp?: number, path?: string } = {}) {
    const body = typeof event === 'string' ? event : JSON.stringify(event)
    return post(options, body, { 'stripe-signature': signatureHeader(body, secret, { timestamp }) }, path)
  }

  const outcomes = () => hooks.map(([name, { outcome }]) => [name, outcome])
  const nothing = { id: undefined, type: undefined, account: undefined, source: undefined, livemode: undefined }

  /** Refused before the event was trusted: no handler, no data of the request in the hooks */
  function expectInvalid(answer: Answer, status: number, code: string) {
    expect(answer).toMatchObject({ status, body: { received: false, code } })
    expect(answer.body).toEqual({ received: false, code })
    expect(hooks.map(([name]) => name)).toEqual(['stripe:webhook:error', 'stripe:webhook'])
    expect(hooks[0]![1]).toEqual({ ...nothing, path: '/hook', outcome: 'invalid', status, duration: expect.any(Number), code, error: expect.objectContaining({ name: 'NuxtStripeError', code }) })
    expect((hooks[0]![1] as StripeWebhookErrorHook).error).not.toHaveProperty('cause')
    expect(hooks[1]![1]).toEqual({ ...nothing, path: '/hook', outcome: 'invalid', status, duration: expect.any(Number) })
    expect(logs()).toContain(code)
  }

  describe('signature', () => {
    it('calls the handler with the event', async () => {
      const handler = vi.fn()
      const event = snapshotEvent({ data: { object: { id: 'pi_1', description: 'Grüße 東京 🎟' } } })

      expect(await deliver({ on: { [TYPE]: handler } }, event)).toMatchObject({ status: 200, body: { received: true } })
      expect(handler).toHaveBeenCalledTimes(1)
      expect(handler.mock.calls[0]![0]).toEqual(event)
      expect(outcomes()).toEqual([['stripe:webhook', 'handled']])
      expect(hooks[0]![1]).toEqual({ path: '/hook', id: event.id, type: TYPE, account: undefined, source: 'platform', livemode: false, outcome: 'handled', status: 200, duration: expect.any(Number) })
      expect(logs()).toBe('')
    })

    it.each<Record<string, string>>([
      {},
      { 'stripe-signature': '' },
      { 'stripe-signature': 'garbage' },
      { 'stripe-signature': 't=1700000000' },
      { 'stripe-signature': 'v1=abc' },
      { 'stripe-signature': 't=1700000000,v0=abc' },
    ])('refuses %j without reading the body, a hook or a second log line', async (headers) => {
      const handler = vi.fn()
      const answer = await post({ on: { [TYPE]: handler } }, JSON.stringify(snapshotEvent()), headers)
      await post({ on: { [TYPE]: handler } }, JSON.stringify(snapshotEvent()), headers)

      expect(answer).toMatchObject({ status: 400, body: { received: false, code: 'NUXT_STRIPE_E011' } })
      expect(handler).not.toHaveBeenCalled()
      expect(hooks).toEqual([])
      expect(logs().split('NUXT_STRIPE_E011')).toHaveLength(2)
    })

    it.each([
      ['another secret', { secret: 'whsec_other' }, undefined],
      ['an old timestamp', { timestamp: -301 }, undefined],
      ['a body that was changed by one byte', {}, (body: string) => body.replace('1000', '9000')],
      ['a byte order mark that was not signed', {}, (body: string) => `\uFEFF${body}`],
      ['an empty body', {}, () => ''],
    ])('refuses %s', async (_label, { secret = PLATFORM, timestamp = 0 }: { secret?: string, timestamp?: number }, change = (body: string) => body) => {
      const handler = vi.fn()
      const body = JSON.stringify(snapshotEvent())
      const header = signatureHeader(body, secret, { timestamp: Math.floor(Date.now() / 1000) + timestamp })

      expectInvalid(await post({ on: { [TYPE]: handler } }, change(body), { 'stripe-signature': header }), 400, 'NUXT_STRIPE_E011')
      expect(handler).not.toHaveBeenCalled()
      expect(logs()).not.toContain('evt_snapshot1')
    })

    it('accepts a signature that is almost 300 seconds old, with one of several signatures', async () => {
      const body = JSON.stringify(thinEvent())
      const header = signatureHeader(body, PLATFORM, { timestamp: Math.floor(Date.now() / 1000) - 298 })

      expect(await post({ on: {} }, body, { 'stripe-signature': `${header.replace('v1=', 'v1=00,v0=11,v1=')}` })).toMatchObject({ status: 200 })
    })
  })

  describe('secrets', () => {
    const three = { platform: PLATFORM, connect: CONNECT, reports: ` whsec_reports\n` }

    it.each([['platform', PLATFORM], ['connect', CONNECT], ['reports', 'whsec_reports']])('tells which of three secrets matched (%s)', async (source, secret) => {
      setConfig({ webhookSecrets: three })
      const handler = vi.fn()
      await deliver({ secrets: ['platform', 'connect', 'reports'], on: { [TYPE]: handler } }, undefined, { secret })

      expect(handler.mock.calls[0]![1]).toMatchObject({ source })
      expect(hooks[0]![1]).toMatchObject({ source })
    })

    it('does not accept a secret that the route does not list', async () => {
      setConfig({ webhookSecrets: three })
      expectInvalid(await deliver({ secrets: ['platform'], on: {} }, undefined, { secret: CONNECT }), 400, 'NUXT_STRIPE_E011')
    })

    it.each([
      ['no secret has a value', { webhookSecrets: { platform: '', connect: ' ' } }, undefined, 'NUXT_STRIPE_WEBHOOK_SECRETS_<NAME>'],
      ['there are no secrets', { webhookSecrets: undefined }, undefined, 'NUXT_STRIPE_WEBHOOK_SECRETS_<NAME>'],
      ['several have a value and the route names none', { webhookSecrets: three }, undefined, 'more than one is set: platform, connect, reports'],
      ['the listed one is blank', { webhookSecrets: { platform: PLATFORM, connect: ' \n' } }, ['connect'], '(empty or not a signing secret: connect)'],
      ['a listed one does not exist', { webhookSecrets: three }, ['platform', 'conect'], 'not in `webhookSecrets`: conect'],
      ['a listed one is a name of the prototype', { webhookSecrets: three }, ['constructor'], 'not in `webhookSecrets`: constructor'],
      ['the list is empty', { webhookSecrets: three }, [], 'NUXT_STRIPE_E010'],
    ])('answers 500 when %s', async (_label, config, secrets, log) => {
      setConfig(config)
      const handler = vi.fn()

      // Signed with an empty secret: some versions of the SDK accept that when the secret is empty
      expect(await deliver({ secrets, on: { [TYPE]: handler } }, undefined, { secret: '' })).toMatchObject({ status: 500, body: { received: false, code: 'NUXT_STRIPE_E010' } })
      expect(handler).not.toHaveBeenCalled()
      expect(logs()).toContain(log)
      expect(logs()).not.toContain('whsec_')
      expect(hooks.map(([name, payload]) => [name, payload.outcome, payload.id])).toEqual([['stripe:webhook:error', 'failed', undefined], ['stripe:webhook', 'failed', undefined]])
    })

    // `docker --env-file` keeps quotes, a template prints `undefined`, and people copy the example of the docs
    it.each(['\'\'', '""', 'undefined', '0', 'changeme', '\u200B', 'whsec_', '\'whsec_\'', 'whsec_...', 'whsec_xxx', 'whsec_your_webhook_secret', 'whsec_changeme', 'whsec_REPLACE_ME'])('never accepts the placeholder %s as a secret', async (placeholder) => {
      setConfig({ webhookSecrets: { platform: PLATFORM, connect: placeholder } })
      const handler = vi.fn()
      const forged = (secrets?: string[]) => deliver({ secrets, on: { [TYPE]: handler } }, snapshotEvent({ account: 'acct_victim' }), { secret: placeholder })

      expect(await forged(['platform', 'connect'])).toMatchObject({ status: 400 })
      expect(await forged()).toMatchObject({ status: 400 })
      expect(await forged(['connect'])).toMatchObject({ status: 500, body: { code: 'NUXT_STRIPE_E010' } })
      expect(handler).not.toHaveBeenCalled()
      expect(logs()).toContain('connect')
    })

    it('ignores a blank secret next to a usable one and warns once', async () => {
      // A name for each variant: the warning is given once per process
      const name = `blank${variants.findIndex(variant => variant.send === send)}`
      setConfig({ webhookSecrets: { platform: PLATFORM, [name]: ' ' } })
      const options: Options = { secrets: [name, 'platform'], on: {} }

      expect(await deliver(options)).toMatchObject({ status: 200 })
      expect(await deliver(options)).toMatchObject({ status: 200 })
      expect(logs().split(`(empty or not a signing secret: ${name})`)).toHaveLength(2)
      for (const secret of ['', ' ']) expect(await deliver(options, undefined, { secret })).toMatchObject({ status: 400 })
    })

    it('answers 500 with the code when there is no secret key', async () => {
      setConfig({ secretKey: '' })
      expect(await deliver({ on: {} })).toMatchObject({ status: 500, body: { received: false, code: 'NUXT_STRIPE_E001' } })
      expect(logs()).toContain('NUXT_STRIPE_E001')
    })
  })

  describe('body', () => {
    const MiB = 1024 * 1024

    it.each([
      ['declares more than 2 MiB', { 'content-length': String(2 * MiB + 1) }, 1],
      ['does not declare its length', {}, 50],
    ])('stops to read a body that %s', async (_label, headers, maxMiB) => {
      let sent = 0
      const chunks = function* () {
        for (; sent < 200; sent++) yield new Uint8Array(MiB)
      }
      const answer = await sendChunks({ on: {} }, { 'stripe-signature': 't=1,v1=a', ...headers }, chunks())

      expectInvalid(answer, 413, 'NUXT_STRIPE_E018')
      expect(answer.headers.get('connection')).toBe('close')
      expect(sent).toBeLessThanOrEqual(maxMiB)
      expect(await deliver({ on: {} })).toMatchObject({ status: 200 })
    })

    it('accepts a chunked body of almost 2 MiB', async () => {
      const json = JSON.stringify(snapshotEvent({ padding: 'ü'.repeat(MiB - 1000) }))
      const bytes = new TextEncoder().encode(json)
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 99_999) controller.enqueue(bytes.slice(i, i + 99_999))
          controller.close()
        },
      })
      expect(await post({ on: {} }, body, { 'stripe-signature': signatureHeader(json, PLATFORM) })).toMatchObject({ status: 200 })
    })

    it.each([
      ['no JSON', 'nothing'],
      ['null', 'null'],
      ['a list', '[]'],
      ['an unknown object', snapshotEvent({ object: 'charge' })],
      ['no livemode', snapshotEvent({ livemode: undefined })],
      ['livemode as text', snapshotEvent({ livemode: 'false' })],
      ['no id', snapshotEvent({ id: undefined })],
      ['an id with a line break', snapshotEvent({ id: 'evt_1\nfake log line' })],
      ['an id of another object', snapshotEvent({ id: 'pi_1' })],
      ['a very long id', snapshotEvent({ id: `evt_${'a'.repeat(251)}` })],
      ['a type with a line break', snapshotEvent({ type: 'a\nb' })],
      ['no type', snapshotEvent({ type: undefined })],
      ['a context that is no text', thinEvent({ context: 5 })],
    ])('refuses a signed body with %s', async (_label, event) => {
      expectInvalid(await deliver({ on: {} }, event), 400, 'NUXT_STRIPE_E012')
    })
  })

  describe('handler', () => {
    it.each(['charge.refunded', 'constructor', 'toString', '__proto__', 'hasOwnProperty'])('answers 200 for a type without a handler (%s)', async (type) => {
      const { store, calls } = memoryStore()
      expect(await deliver({ store, on: { [TYPE]: vi.fn() } }, snapshotEvent({ type }))).toMatchObject({ status: 200, body: { received: true } })
      expect(outcomes()).toEqual([['stripe:webhook', 'unhandled']])
      expect(calls).toEqual([])
    })

    it.each([
      ['sk_test_mode', true, 'skipped'],
      ['sk_live_mode', false, 'skipped'],
      ['sk_live_mode', true, 'handled'],
      ['rk_test_mode', false, 'handled'],
      ['mock_key', true, 'handled'],
      ['mock_key', false, 'handled'],
    ])('with the key %s and livemode %s: %s', async (secretKey, livemode, outcome) => {
      setConfig({ secretKey })
      const handler = vi.fn()
      const { store, calls } = memoryStore()

      expect(await deliver({ store, on: { [TYPE]: handler } }, snapshotEvent({ livemode }))).toMatchObject({ status: 200, body: { received: true } })
      expect(outcomes()).toEqual([['stripe:webhook', outcome]])
      expect(handler).toHaveBeenCalledTimes(outcome === 'handled' ? 1 : 0)
      expect(calls).toHaveLength(outcome === 'handled' ? 2 : 0)
      expect(logs().includes('NUXT_STRIPE_E013')).toBe(outcome === 'skipped')
    })

    it('runs nothing with a quoted live key, whose mode is not known', async () => {
      setConfig({ secretKey: '\'sk_live_mode\'' })
      const handler = vi.fn()

      expect(await deliver({ on: { [TYPE]: handler } }, snapshotEvent({ livemode: false }))).toMatchObject({ status: 500 })
      expect(handler).not.toHaveBeenCalled()
    })

    it('answers 500 with a code only, and logs the cause without its data', async () => {
      const error = Object.assign(new Error('Card declined for pi_1_secret_abc', { cause: new Error('Inner sk_test_inner') }), {
        type: 'StripeCardError',
        payment_intent: { client_secret: 'pi_1_secret_abc', receipt_email: 'buyer@example.com' },
      })
      const answer = await deliver({ on: { [TYPE]: () => {
        throw error
      } } }, snapshotEvent({ account: 'acct_1' }))

      expect(answer).toMatchObject({ status: 500 })
      expect(answer.body).toEqual({ received: false, code: 'NUXT_STRIPE_E015' })
      expect(outcomes()).toEqual([['stripe:webhook:error', 'failed'], ['stripe:webhook', 'failed']])
      expect(hooks[0]![1]).toMatchObject({ id: 'evt_snapshot1', type: TYPE, account: 'acct_1', source: 'platform', livemode: false, status: 500, code: 'NUXT_STRIPE_E015', error })
      for (const text of ['NUXT_STRIPE_E015', 'evt_snapshot1', TYPE, 'acct_1', 'Card declined', 'Inner']) expect(logs()).toContain(text)
      expect(logs()).not.toMatch(/secret_abc|buyer@example\.com|sk_test_inner/)
    })

    it('answers 409 for retryLater()', async () => {
      const { store, names } = memoryStore()
      const answer = await deliver({ store, on: { [TYPE]: async () => {
        throw retryLater('order not written yet')
      } } })

      expect(answer).toMatchObject({ status: 409 })
      expect(answer.body).toEqual({ received: false })
      expect(outcomes()).toEqual([['stripe:webhook', 'retry']])
      expect(names()).toEqual(['claim', 'release'])
      expect(logs()).toContain('order not written yet')
    })

    it('does not log the body or the header of an error of the SDK', async () => {
      await deliver({ on: { [TYPE]: (event) => {
        new Stripe('sk_test_x').webhooks.constructEvent(JSON.stringify({ ...event, email: 'buyer@example.com' }), 't=1,v1=headervalue', 'whsec_x')
      } } })
      expect(logs()).toContain('StripeSignatureVerificationError')
      expect(logs()).not.toMatch(/buyer@example\.com|headervalue|whsec_x/)
    })

    it.each([undefined, null, 'text'])('answers 500 when it throws %j', async (thrown) => {
      expect(await deliver({ on: { [TYPE]: () => {
        throw thrown
      } } })).toMatchObject({ status: 500, body: { code: 'NUXT_STRIPE_E015' } })
    })
  })

  describe('account', () => {
    async function contextOf(event: Record<string, unknown>) {
      let context: StripeWebhookContext | undefined
      expect(await deliver({ on: { [event.type as string]: (_: unknown, received: StripeWebhookContext) => {
        context = received
      } } }, event)).toMatchObject({ status: 200 })
      return context!
    }

    it.each([
      ['snapshot', snapshotEvent({ account: 'acct_7' })],
      ['thin', thinEvent({ type: 'v1.billing.meter.error_report_triggered', context: 'org_1/acct_7', related_object: null })],
    ])('binds `stripe` to the account of a %s event', async (_label, event) => {
      const context = await contextOf(event)
      expect(context.account).toBe('acct_7')
      expect(context.stripe).toBe(context.stripe)

      await context.stripe.balance.retrieve()
      await context.platform.balance.retrieve()
      expect(api.requests.map(({ headers }) => headers['stripe-account'])).toEqual(['acct_7', undefined])
      await expect(context.stripe.balance.retrieve({}, { stripeAccount: 'acct_8' })).rejects.toMatchObject({ code: 'NUXT_STRIPE_E005' })
      expect(hooks[0]![1]).toMatchObject({ account: 'acct_7' })
    })

    it('uses the platform client for an event of the platform', async () => {
      const context = await contextOf(snapshotEvent())
      expect(context.account).toBeUndefined()
      expect(context.stripe).toBe(context.platform)
    })

    it('has no client for an account that is not known', async () => {
      const event = thinEvent({ type: 'v2.core.account_link.returned', related_object: null })
      const context = await contextOf(event)
      expect(context.account).toBeUndefined()
      expect(() => context.stripe).toThrowError(/NUXT_STRIPE_E016/)
      expect(context.platform).toBeInstanceOf(Stripe)

      const options: Options = { on: { 'v2.core.account_link.returned': (_event, { stripe }) => stripe.balance.retrieve() } }
      expect(await deliver(options, event)).toMatchObject({ status: 500, body: { code: 'NUXT_STRIPE_E015' } })
      expect(logs()).toContain('NUXT_STRIPE_E016')
      expect(api.requests).toEqual([])
    })

    it('lets a thin event load its data in its own context', async () => {
      let related: unknown
      const event = thinEvent({ context: 'acct_7' })
      await deliver({ on: { 'v2.core.account[requirements].updated': async (received) => {
        await received.fetchEvent()
        related = await received.fetchRelatedObject()
      } } }, event)

      expect(related).toMatchObject({ id: 'obj_1' })
      expect(api.requests.map(({ url, headers }) => [url, headers['stripe-context']])).toEqual([
        ['/v2/core/events/evt_thin1', 'acct_7'],
        ['/v2/core/accounts/acct_1', 'acct_7'],
      ])
    })
  })

  describe('event store', () => {
    it('claims, runs and completes with one token', async () => {
      const { store, calls, names } = memoryStore()
      const options: Options = { store, on: { [TYPE]: () => void calls.push(['handler', {} as StripeEventClaim]) } }

      expect(await deliver(options, snapshotEvent({ account: 'acct_1' }))).toMatchObject({ status: 200 })
      expect(names()).toEqual(['claim', 'handler', 'complete'])
      const claim = calls[0]![1]
      expect(claim).toEqual({ key: 'platform:evt_snapshot1', token: expect.stringMatching(/^[0-9a-f-]{36}$/), id: 'evt_snapshot1', type: TYPE, account: 'acct_1', source: 'platform', livemode: false, payload: JSON.stringify(snapshotEvent({ account: 'acct_1' })) })
      expect(calls[2]![1]).toBe(claim)

      expect(await deliver(options)).toMatchObject({ status: 200, body: { received: true } })
      expect(outcomes().at(-1)).toEqual(['stripe:webhook', 'duplicate'])
      expect(names()).toEqual(['claim', 'handler', 'complete', 'claim'])
      expect(calls[3]![1].token).not.toBe(claim.token)
    })

    it.each([
      ['snapshot', TYPE, snapshotEvent({ data: { object: { id: 'pi_1', description: 'Grüße 東京 🎟' } } })],
      ['thin', 'v2.core.account[requirements].updated', thinEvent({ context: 'acct_7' })],
    ])('gives the store the signed text of a %s event, whatever the handler does with it', async (_label, type, event) => {
      const { store, calls } = memoryStore()
      const json = JSON.stringify(event, null, 2)
      await deliver({ store, on: { [type]: (received: object) => {
        Object.assign(received, { id: 'evt_changed' })
      } } }, json)

      expect(calls.map(([name, { payload }]) => [name, payload])).toEqual([['claim', json], ['complete', json]])
    })

    it('has another key for each secret and format', async () => {
      setConfig({ webhookSecrets: { platform: PLATFORM, connect: CONNECT } })
      const { store, calls } = memoryStore()
      const handler = vi.fn()
      const options: Options = { secrets: ['platform', 'connect'], store, on: { 'account.updated': handler } }
      await deliver(options, snapshotEvent({ id: 'evt_1', type: 'account.updated' }))
      await deliver(options, snapshotEvent({ id: 'evt_1', type: 'account.updated' }), { secret: CONNECT })
      await deliver(options, thinEvent({ id: 'evt_1', type: 'account.updated' }))

      expect(calls.filter(([name]) => name === 'claim').map(([, { key }]) => key)).toEqual(['platform:evt_1', 'connect:evt_1', 'platform:evt_1:thin'])
      expect(handler).toHaveBeenCalledTimes(3)
    })

    it('runs one of 30 parallel deliveries', async () => {
      const { store } = memoryStore()
      const handler = vi.fn(() => new Promise(resolve => setTimeout(resolve, 100)))
      const answers = await Promise.all(Array.from({ length: 30 }, () => deliver({ store, on: { [TYPE]: handler } })))

      expect(handler).toHaveBeenCalledTimes(1)
      expect(answers.map(({ status }) => status).sort()).toEqual([200, ...Array(29).fill(409)])
      expect(answers.find(({ status }) => status === 409)!.body).toEqual({ received: false })
      expect(outcomes().filter(([, outcome]) => outcome === 'busy')).toHaveLength(29)
    })

    it('runs the event again after the handler threw', async () => {
      const { store, calls, names } = memoryStore()
      const error = new Error('database down')
      const handler = vi.fn().mockRejectedValueOnce(error)
      const options: Options = { store, on: { [TYPE]: handler } }

      expect(await deliver(options)).toMatchObject({ status: 500 })
      expect(calls[1]).toEqual(['release', calls[0]![1], error])
      expect(await deliver(options)).toMatchObject({ status: 200 })
      expect(names()).toEqual(['claim', 'release', 'claim', 'complete'])
    })

    it.each<[string, Options['store'] | (() => unknown)]>([
      ['`claim` rejects', memoryStore({ claim: () => Promise.reject(new Error('store down')) }).store],
      ['`claim` throws', memoryStore({ claim: () => {
        throw new Error('store down')
      } }).store],
      ['`claim` returns something else', memoryStore({ claim: async () => true as never }).store],
      ['the function rejects', () => Promise.reject(new Error('store down'))],
      ['the function returns nothing', () => undefined],
    ])('does not run the handler when %s', async (_label, store) => {
      const handler = vi.fn()
      expect(await deliver({ store: store as Options['store'], on: { [TYPE]: handler } })).toMatchObject({ status: 500, body: { received: false, code: 'NUXT_STRIPE_E014' } })
      expect(handler).not.toHaveBeenCalled()
      expect(hooks[0]).toMatchObject(['stripe:webhook:error', { code: 'NUXT_STRIPE_E014', id: 'evt_snapshot1' }])
      expect(logs()).toMatch(/NUXT_STRIPE_E014[\s\S]*evt_snapshot1/)
    })

    it('does not release the claim when `complete` fails', async () => {
      const { store, names } = memoryStore({ complete: () => Promise.reject(new Error('store down')) })
      const handler = vi.fn()
      expect(await deliver({ store, on: { [TYPE]: handler } })).toMatchObject({ status: 500, body: { code: 'NUXT_STRIPE_E014' } })
      expect(handler).toHaveBeenCalledTimes(1)
      expect(names()).toEqual(['claim'])
    })

    it('keeps the error of the handler when `release` fails', async () => {
      const { store } = memoryStore({ release: () => Promise.reject(new Error('store down')) })
      expect(await deliver({ store, on: { [TYPE]: () => Promise.reject(new Error('handler down')) } })).toMatchObject({ status: 500, body: { code: 'NUXT_STRIPE_E015' } })
      expect(await deliver({ store: memoryStore({ release: store.release }).store, on: { [TYPE]: () => Promise.reject(retryLater()) } })).toMatchObject({ status: 409 })
      expect(logs()).toContain('store down')
      expect(logs()).toContain('handler down')
    })

    it('calls the function once per delivery, with the event of the request', async () => {
      const { store } = memoryStore()
      const create = vi.fn(async () => store)
      let event: unknown
      await deliver({ store: create, on: { [TYPE]: (_event, context) => {
        event = context.event
      } } })
      expect(create).toHaveBeenCalledTimes(1)
      expect(create).toHaveBeenCalledWith(event)
      expect(event).toHaveProperty('context')
    })
  })

  describe('DevTools', () => {
    const symbol = Symbol.for('@shooteger/nuxt-stripe:devtools')
    let messages: Record<string, unknown>[]

    beforeEach(() => {
      messages = []
      Object.assign(globalThis, { [symbol]: (message: Record<string, unknown>) => messages.push(message) })
    })
    afterEach(() => void Reflect.deleteProperty(globalThis, symbol))

    function replay(options: Options, event = snapshotEvent()) {
      const body = JSON.stringify(event)
      return post(options, body, { 'stripe-signature': signatureHeader(body, PLATFORM), 'x-nuxt-stripe-replay': '1' })
    }

    it('gets the event, and a replay does not use the store', async () => {
      const { store, names } = memoryStore()
      const handler = vi.fn()
      const options: Options = { store, on: { [TYPE]: handler } }
      await deliver(options)
      await replay(options)

      expect(handler).toHaveBeenCalledTimes(2)
      expect(names()).toEqual(['claim', 'complete'])
      expect(messages.map(({ replay, outcome }) => [replay, outcome])).toEqual([[false, 'handled'], [true, 'handled']])
      expect(messages[0]).toMatchObject({ v: 1, kind: 'webhook', at: expect.any(Number), path: '/hook', thin: false, id: 'evt_snapshot1', body: JSON.stringify(snapshotEvent()) })
    })

    it('gets no body or error text of an invalid delivery, or with a key that is no test key', async () => {
      await deliver({ on: {} }, undefined, { secret: 'whsec_other' })
      expect(messages[0]).toMatchObject({ outcome: 'invalid', code: 'NUXT_STRIPE_E011', body: undefined, id: undefined })

      for (const secretKey of ['sk_live_x', 'unknown']) {
        setConfig({ secretKey })
        await deliver({ on: { [TYPE]: () => Promise.reject(new Error('buyer data')) } }, snapshotEvent({ livemode: true }))
        expect(messages.at(-1)).toMatchObject({ outcome: 'failed', code: 'NUXT_STRIPE_E015', body: undefined, error: undefined })
      }
    })

    it.each([
      ['with a live key', 'sk_live_x', true, true],
      ['with an unknown key', 'unknown', false, true],
      ['without the DevTools', 'sk_test_x', false, false],
    ])('has no replay %s', async (_label, secretKey, livemode, devtools) => {
      if (!devtools) Reflect.deleteProperty(globalThis, symbol)
      setConfig({ secretKey })
      const { store, names } = memoryStore()
      await replay({ store, on: { [TYPE]: vi.fn() } }, snapshotEvent({ livemode }))
      expect(names()).toEqual(['claim', 'complete'])
    })

    describe('while a stripe listen of the panel runs', () => {
      const CLI = 'whsec_cli'
      let secrets: string[]

      beforeEach(() => {
        secrets = [CLI]
        // The names of the real one, see test/devtools/channel.test.ts
        const source = ({ account }: { account?: unknown }, names: string[]) => names.find(name => name === (account ? 'connect' : 'platform')) ?? names[0]
        Object.assign((globalThis as Record<symbol, object>)[symbol]!, { listen: { secrets: () => secrets, source } })
      })

      it('needs no secret in the config, and refuses the same event after the end of the command', async () => {
        setConfig({ webhookSecrets: { platform: '', connect: '' } })
        const handler = vi.fn()
        const options: Options = { secrets: ['platform'], on: { [TYPE]: handler } }
        expect(await deliver(options, undefined, { secret: CLI })).toMatchObject({ status: 200 })
        expect(messages.at(-1)).toMatchObject({ source: 'platform', outcome: 'handled' })

        secrets = []
        expect(await deliver(options, undefined, { secret: CLI })).toMatchObject({ status: 500, body: { code: 'NUXT_STRIPE_E010' } })
        expect(handler).toHaveBeenCalledTimes(1)
      })

      it('still accepts the secret of the config, with its name', async () => {
        setConfig({ webhookSecrets: { platform: '', billing: 'whsec_billing' } })
        await deliver({ secrets: ['platform', 'billing'], on: { [TYPE]: () => {} } }, undefined, { secret: 'whsec_billing' })
        expect(messages.at(-1)).toMatchObject({ source: 'billing', outcome: 'handled' })
      })

      it('refuses every other secret', async () => {
        expect(await deliver({ on: {} }, undefined, { secret: 'whsec_other' })).toMatchObject({ status: 400 })
      })

      // One secret signs all events of the CLI. In production, each endpoint has its own
      it('names the source by the event, so that keys in the store are the ones of production', async () => {
        const { store, calls } = memoryStore()
        const sources: string[] = []
        const options: Options = { secrets: ['platform', 'connect'], store, on: { [TYPE]: (_event, { source }) => void sources.push(source) } }
        await deliver(options, snapshotEvent({ id: 'evt_1' }), { secret: CLI })
        await deliver(options, snapshotEvent({ id: 'evt_2', account: 'acct_1' }), { secret: CLI })

        expect(sources).toEqual(['platform', 'connect'])
        expect(calls.filter(([name]) => name === 'claim').map(([, { key }]) => key)).toEqual(['platform:evt_1', 'connect:evt_2'])
      })
    })
  })

  it('logs what anybody can cause once per minute', async () => {
    const forge = () => deliver({ on: {} }, undefined, { secret: 'whsec_other' })
    await forge()
    await forge()
    expect(logs().split('NUXT_STRIPE_E011')).toHaveLength(2)
    vi.setSystemTime(Date.now() + 61_000)
    await forge()
    expect(logs().split('NUXT_STRIPE_E011')).toHaveLength(3)
  })

  describe('with more than one route', () => {
    const wrong = { secret: 'whsec_other' }

    it('names the route in the hooks, without the query', async () => {
      await deliver({ on: {} }, undefined, { path: '/api/a?token=private' })
      await deliver({ on: {} }, undefined, { ...wrong, path: '/api/b?token=private' })
      await deliver({ on: { [TYPE]: () => Promise.reject(new Error('down')) } }, undefined, { path: '/api/c' })

      expect(hooks.map(([name, { path }]) => [name, path])).toEqual([
        ['stripe:webhook', '/api/a'],
        ['stripe:webhook:error', '/api/b'],
        ['stripe:webhook', '/api/b'],
        ['stripe:webhook:error', '/api/c'],
        ['stripe:webhook', '/api/c'],
      ])
    })

    it('logs the problem of each route', async () => {
      await deliver({ on: {} }, undefined, { ...wrong, path: '/api/a?token=private' })
      await deliver({ on: {} }, undefined, { ...wrong, path: '/api/b' })
      await post({ on: {} }, '{}', {}, '/api/c')
      await deliver({ on: {} }, undefined, { ...wrong, path: '/api/a' })
      await deliver({ secrets: ['connect'], on: {} }, undefined, { path: '/api/d' })
      await deliver({ on: {} }, snapshotEvent({ livemode: true }), { path: '/api/e' })
      await deliver({ on: { [TYPE]: () => Promise.reject(new Error('down')) } }, undefined, { path: '/api/f' })

      expect([...logs().matchAll(/(NUXT_STRIPE_E\d+):.*\broute: ([^\s)]+)\)/g)].map(([, code, path]) => [code, path]).sort()).toEqual([
        ['NUXT_STRIPE_E010', '/api/d'],
        ['NUXT_STRIPE_E011', '/api/a'],
        ['NUXT_STRIPE_E011', '/api/b'],
        ['NUXT_STRIPE_E011', '/api/c'],
        ['NUXT_STRIPE_E013', '/api/e'],
        ['NUXT_STRIPE_E015', '/api/f'],
      ])
      expect(logs()).not.toContain('private')
    })

    // `[tenant].post.ts` answers every path, so the sender chooses it
    it('limits the lines when a sender makes up paths', async () => {
      for (let i = 0; i < 50; i++) await deliver({ on: {} }, undefined, { ...wrong, path: `/api/${i}/${'x'.repeat(1000)}` })
      const lines = logs().split('\n').filter(line => line.includes('NUXT_STRIPE_E011'))

      expect(lines).toHaveLength(20)
      expect(Math.max(...lines.map(line => line.length))).toBeLessThan(600)
    })
  })

  it('waits for the hooks before it answers, and ignores their errors', async () => {
    let finished = false
    runtime.hook('stripe:webhook', async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
      finished = true
      throw new Error('monitoring down')
    })
    expect(await deliver({ on: {} })).toMatchObject({ status: 200 })
    expect(finished).toBe(true)
    expect(logs()).toContain('monitoring down')
  })
})

describe('thin events on a runtime without synchronous crypto', () => {
  it('answers 500 with E017 when the SDK only has the synchronous function', async () => {
    runtime.reset()
    runtime.config = { stripe: { secretKey: 'sk_test_old_sdk', options: api.options, webhookSecrets: { platform: PLATFORM } } }
    const logs = spyOnLogs()
    const stripe = nuxt.createServerStripe()
    Object.assign(stripe, {
      parseEventNotificationAsync: undefined,
      parseEventNotification() {
        throw new Error('SubtleCryptoProvider cannot be used in a synchronous context.\nUse `await constructEventAsync(...)`')
      },
    })
    const body = JSON.stringify(thinEvent())
    const response = await variants[0]!.send({ on: {} }, { method: 'POST', body, headers: { 'stripe-signature': signatureHeader(body, PLATFORM) } })

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ received: false, code: 'NUXT_STRIPE_E017' })
    expect(logs()).toContain('NUXT_STRIPE_E017')
    vi.restoreAllMocks()
  })
})

describe('webhookAccount', () => {
  const account = (event: object) => webhookAccount(event as never)
  const context = (...segments: string[]) => new (Stripe as unknown as { StripeContext: new (segments: string[]) => unknown }).StripeContext(segments)

  it.each([
    ['snapshot of a connected account', snapshotEvent({ type: 'account.updated', account: 'acct_1' }), { account: 'acct_1' }],
    ['`account` before `context`', snapshotEvent({ account: 'acct_1', context: 'acct_2' }), { account: 'acct_1' }],
    ['snapshot of the platform', snapshotEvent(), { none: true }],
    ['snapshot with empty fields', snapshotEvent({ account: null, context: null }), { none: true }],
    ['context', thinEvent({ type: 'v1.billing.meter.no_meter_found', context: 'acct_1', related_object: null }), { account: 'acct_1' }],
    ['context of an organization', thinEvent({ context: 'org_1/acct_2' }), { account: 'acct_2' }],
    ['StripeContext', thinEvent({ context: context('org_1', 'acct_2') }), { account: 'acct_2' }],
    ['v2 account', thinEvent({ type: 'v2.core.account[configuration.merchant].capability_status_updated' }), { account: 'acct_1' }],
    ['closed v2 account', thinEvent({ type: 'v2.core.account.closed' }), { account: 'acct_1' }],
    ['person of a v2 account', thinEvent({ type: 'v2.core.account_person.created', related_object: { id: 'person_1', type: 'v2.core.account_person', url: '/v2/core/accounts/acct_1/persons/person_1' } }), { account: 'acct_1' }],
    ['thin event of the platform', thinEvent({ type: 'v2.core.event_destination.ping', related_object: { id: 'ed_1', type: 'v2.core.event_destination', url: '/v2/core/event_destinations/ed_1' } }), { none: true }],
  ])('%s', (_label, event, expected) => {
    expect(account(event)).toEqual(expected)
  })

  it.each([
    ['an empty `account`', snapshotEvent({ account: '' })],
    ['an `account` that is no id', snapshotEvent({ account: { id: 'acct_1' } })],
    ['a context that ends with an organization', thinEvent({ context: 'org_1' })],
    ['an empty context', thinEvent({ context: '' })],
    ['an empty StripeContext', thinEvent({ context: context() })],
    ['a v2 account without an id', thinEvent({ related_object: { type: 'v2.core.account' } })],
    ['a person with another URL', thinEvent({ type: 'v2.core.account_person.updated', related_object: { id: 'person_1', type: 'v2.core.account_person', url: '/v2/core/persons/person_1' } })],
    ['a person without an object', thinEvent({ type: 'v2.core.account_person.deleted', related_object: null })],
    ['an account link', thinEvent({ type: 'v2.core.account_link.returned', related_object: null })],
  ])('is unresolved with %s', (_label, event) => {
    expect(account(event)).toEqual({ unresolved: expect.any(String) })
  })
})
