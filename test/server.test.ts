import { request } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { fetch, getServerLogs, setup, startServer, url } from '@nuxt/test-utils'
import { startStripeServer } from './utils/stripeServer'
import { signStripeEvent } from '../src/test-utils'
import { snapshotEvent, thinEvent } from './utils/webhookEvents'

const PLATFORM = 'whsec_platform'
const CONNECT = 'whsec_connect_env'

describe('tenants, webhooks and hooks in a built server', async () => {
  const stripeApi = await startStripeServer()
  afterAll(() => stripeApi.close())
  const env = { NUXT_STRIPE_OPTIONS_PORT: String(stripeApi.options.port), NUXT_STRIPE_WEBHOOK_SECRETS_CONNECT: CONNECT }

  await setup({ rootDir: fileURLToPath(new URL('./fixtures/server-routes', import.meta.url)), env })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Entry = [name: string, payload: any]
  const getJson = async (path: string) => (await fetch(path)).json()
  const readLog = async (name?: string): Promise<Entry[]> =>
    (await getJson('/api/log')).log.filter((entry: Entry) => !name || entry[0] === name)

  let events = 0
  async function deliver(event: { id: string }, secret = PLATFORM) {
    const response = await fetch('/api/webhook', { method: 'POST', ...await signStripeEvent(event, secret) })
    return { status: response.status, body: await response.json() }
  }
  const payment = (account: string | undefined, order: string, overrides = {}) => snapshotEvent({
    id: `evt_e2e${++events}`,
    account,
    data: { object: { id: 'pi_1', object: 'payment_intent', amount: 1000, metadata: { order } } },
    ...overrides,
  })

  it('creates the platform client once, already for a plugin', async () => {
    expect(await readLog('stripe:client')).toEqual([['stripe:client', {}]])
    expect(await getJson('/api/platform')).toEqual({ isShared: true })
    expect(await readLog('stripe:client')).toEqual([])
  })

  describe('requests', () => {
    beforeEach(async () => {
      stripeApi.reset()
      await readLog()
    })

    it('never leave their account when two tenants use the server at the same time', async () => {
      stripeApi.reply = ({ url }) => ({ body: { id: url.split('/').at(-1), object: 'customer' } })
      const answers = await Promise.all(Array.from({ length: 40 }, (_, i) => getJson(`/api/tenant/acct_${i % 2}`)))

      expect(answers).toEqual(answers.map((_, i) => ({ id: `cus_acct_${i % 2}`, other: 'NUXT_STRIPE_E005', isHookSync: true })))
      expect(stripeApi.requests).toHaveLength(40)
      for (const { url, headers } of stripeApi.requests) expect(url).toBe(`/v1/customers/cus_${headers['stripe-account']}`)

      const hooks = await readLog('stripe:request')
      expect(hooks.filter(([, { status }]) => status === 200)).toHaveLength(40)
      expect(hooks.filter(([, { status, stripeAccount }]) => status === 0 && stripeAccount === 'acct_other')).toHaveLength(40)
    })

    it('are not sent for an account id that is not valid', async () => {
      expect((await fetch('/api/tenant/undefined')).status).toBe(500)
      expect(stripeApi.requests).toEqual([])
    })
  })

  it('creates an account session on the platform for the account of the user', async () => {
    stripeApi.reply = () => ({ body: { object: 'account_session', client_secret: 'accs_secret__1' } })
    const response = await fetch('/api/account-session', { method: 'POST', body: '{"account":"acct_other"}' })

    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ clientSecret: 'accs_secret__1' })
    const { url, headers, body } = stripeApi.requests.at(-1)!
    expect({ url, account: headers['stripe-account'], body: decodeURIComponent(body) })
      .toEqual({ url: '/v1/account_sessions', account: undefined, body: 'account=acct_own&components[payments][enabled]=true' })
  })

  describe('webhook', () => {
    beforeEach(async () => {
      stripeApi.reset()
      await readLog()
    })

    it('runs the handler on the account of the event, once', async () => {
      const event = payment('acct_shop', 'order_1')
      expect(await deliver(event, CONNECT)).toEqual({ status: 200, body: { received: true } })
      expect(await deliver(event, CONNECT)).toEqual({ status: 200, body: { received: true } })

      const log = await readLog()
      expect(log.filter(([name]) => name === 'handler')).toEqual([['handler', { isPaid: true, account: 'acct_shop', source: 'connect', isPlatform: false, hasEvent: true }]])
      expect(log.filter(([name]) => name === 'stripe:webhook').map(([, { outcome }]) => outcome)).toEqual(['handled', 'duplicate'])
      expect(stripeApi.requests.map(({ headers }) => headers['stripe-account'])).toEqual(['acct_shop'])
    })

    it('lets a handler see that another account has copied the order id', async () => {
      await deliver(payment('acct_attacker', 'order_1'), CONNECT)
      await deliver(payment(undefined, 'order_1'))

      expect((await readLog('handler')).map(([, { isPaid, account, isPlatform }]) => [isPaid, account, isPlatform])).toEqual([
        [false, 'acct_attacker', false],
        [false, undefined, true],
      ])
    })

    it('loads the object of a thin event', async () => {
      stripeApi.reply = () => ({ body: { id: 'acct_7', object: 'v2.core.account' } })
      const related = { id: 'acct_7', type: 'v2.core.account', url: '/v2/core/accounts/acct_7' }
      expect(await deliver(thinEvent({ related_object: related }) as { id: string })).toMatchObject({ status: 200 })

      expect(await readLog('handler')).toEqual([['handler', { account: 'acct_7', related: 'acct_7' }]])
      expect(stripeApi.requests.map(({ url, headers }) => [url, headers['stripe-account']])).toEqual([['/v2/core/accounts/acct_7', undefined], ['/v1/balance', 'acct_7']])
    })

    it('refuses a forged event', async () => {
      expect(await deliver(payment('acct_shop', 'order_1'), 'whsec_forged')).toEqual({ status: 400, body: { received: false, code: 'NUXT_STRIPE_E011' } })
      const log = await readLog()
      expect(log.map(([name, { path, outcome, id }]) => [name, path, outcome, id])).toEqual([['stripe:webhook:error', '/api/webhook', 'invalid', undefined], ['stripe:webhook', '/api/webhook', 'invalid', undefined]])
    })

    it('answers errors of a handler without their status, text or data', async () => {
      expect(await deliver(payment(undefined, '', { type: 'payment_intent.processing' }))).toEqual({ status: 409, body: { received: false } })
      expect(await deliver(payment(undefined, '', { type: 'payment_intent.payment_failed' }))).toEqual({ status: 500, body: { received: false, code: 'NUXT_STRIPE_E015' } })

      await expect.poll(() => getServerLogs().join('\n')).toContain('handler failed')
      expect(getServerLogs().join('\n')).not.toContain('buyer@example.com')
    })

    it('stops to read a body without a declared length, and keeps running', async () => {
      const req = request(url('/api/webhook'), { method: 'POST', headers: { 'stripe-signature': 't=1,v1=a' } }).on('error', () => {})
      let response: IncomingMessage | undefined
      req.on('response', answer => response = answer)
      let sent = 0
      while (!response && sent < 200) {
        req.write(new Uint8Array(1024 * 1024))
        sent++
        await new Promise(resolve => setTimeout(resolve, 10))
      }

      expect(response?.statusCode).toBe(413)
      expect(response?.headers.connection).toBe('close')
      req.destroy()
      expect(await deliver(payment(undefined, ''))).toMatchObject({ status: 200 })
    })
  })

  // Restarts the server; keep this last
  it('answers 500 when a route names a secret that has no value', async () => {
    await startServer({ env: { ...env, NUXT_STRIPE_WEBHOOK_SECRETS_CONNECT: '', NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM: ' ' } })
    expect(await deliver(payment(undefined, ''))).toEqual({ status: 500, body: { received: false, code: 'NUXT_STRIPE_E010' } })
  })
})
