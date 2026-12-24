import { randomUUID } from 'node:crypto'
import { request as requestHttp } from 'node:http'
import { request as requestHttps } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { StripeDevtoolsMessage, StripeDevtoolsRequest } from '../runtime/server/devtools'
import type { StripeWebhookEventType } from '../runtime/types'
import { isAccountId } from '../runtime/utils/keys'
import { mockStripeEvent } from '../test-utils/events'
import type { StripeWebhookRoute } from '../webhook-routes'
import { redact } from './state'
import type { DevtoolsState, WebhookEntry } from './state'

/** What decides if the panel and agents may send events. Read again for every action */
export interface Setup {
  /** Of the dev server, undefined until it listens or when it uses a socket file */
  address: AddressInfo | undefined
  https: boolean
  baseURL: string
  authorization: boolean
  /** `true` or host names, from every option that has some */
  allowedHosts: true | string[]
  routes: StripeWebhookRoute[]
}

function isLoopback(host: string): boolean {
  const name = host.toLowerCase().replace(/^\.|^\[|\]$/g, '')
  return name === 'localhost' || name.endsWith('.localhost') || name === '::1' || /^127(?:\.\d{1,3}){3}$/.test(name)
}

/** Why events can only be read, or undefined when replay and `trigger` are allowed */
export function readOnlyReason(state: Pick<DevtoolsState, 'server'>, setup: Omit<Setup, 'routes' | 'https' | 'baseURL'>): string | undefined {
  const mode = state.server?.mode
  if (!mode) return 'the server has not reported its Stripe key yet'
  if (mode === 'none') return 'no secret key is configured'
  if (mode === 'live') return 'the server uses a live key'
  if (mode !== 'test') return 'the secret key is not recognized as a test key'
  if (!setup.authorization) return 'the authorization of the DevTools is turned off'
  if (!setup.address || !isLoopback(setup.address.address)) return 'the dev server can be reached from the network'
  if (setup.allowedHosts === true) return 'the dev server accepts every host name (allowedHosts)'
  const host = setup.allowedHosts.find(host => !isLoopback(host))
  if (host) return `the dev server accepts the host name ${host} (allowedHosts)`
  return undefined
}

/** Joined with the base URL of the app */
export function routePath(setup: Pick<Setup, 'baseURL'>, route: string): string {
  return setup.baseURL.replace(/\/$/, '') + route
}

/** The route that may be used to send this webhook again */
export function replayRoute(setup: Pick<Setup, 'routes' | 'baseURL'>, entry: WebhookEntry): StripeWebhookRoute | undefined {
  return setup.routes.find(({ route, exact }) => exact && (entry.path === route || entry.path === routePath(setup, route)))
}

export interface DeliveryResult {
  status: number
  outcome?: string
  duration?: number
  code?: string
  untrustedErrorText?: string
}

type Answer = Extract<StripeDevtoolsMessage, { kind: 'signed' | 'answer' }>
type Question = Exclude<StripeDevtoolsRequest, { kind: 'listen' }>
// Not `Omit`, that would merge the union into one type
type WithoutId<T> = T extends unknown ? Omit<T, 'v' | 'id'> : never

export function createActions(options: {
  state: DevtoolsState
  setup: () => Setup
  send: (message: Question) => void
}) {
  const { state, setup, send } = options
  const waiting = new Map<string, (answer: Answer) => void>()

  function assertAllowed() {
    const reason = readOnlyReason(state, setup())
    if (reason) throw new Error(`Not possible, because ${reason}.`)
  }

  /** Waits for the answer of the server. undefined = it did not answer in time */
  async function ask(question: WithoutId<Question>, timeout = 5000): Promise<Answer | undefined> {
    const id = randomUUID()
    const answer = await new Promise<Answer | undefined>((resolve) => {
      const timer = setTimeout(resolve, timeout)
      waiting.set(id, (result) => {
        clearTimeout(timer)
        resolve(result)
      })
      send({ ...question, v: 1, id } as Question)
    })
    waiting.delete(id)
    return answer
  }

  async function sign(body: string, source?: string): Promise<Record<string, string>> {
    const answer = await ask({ kind: 'sign', body, source })
    const headers = answer?.kind === 'signed' && answer.headers
    if (!headers) throw new Error('The server did not sign the event. It needs a test key, a webhook secret and a test event.')
    return headers
  }

  function post(path: string, body: string, headers: Record<string, string>): Promise<{ status: number, code: string | undefined }> {
    const { address, https } = setup()
    return new Promise((resolve, reject) => {
      const send = https ? requestHttps : requestHttp
      const request = send({
        host: address!.address,
        port: address!.port,
        path,
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
        // The certificate of a dev server is self-signed. The request never leaves this machine
        rejectUnauthorized: false,
        timeout: 60_000,
      }, (response) => {
        let answer = ''
        response.setEncoding('utf8')
        response.on('data', chunk => answer = (answer + chunk).slice(0, 1000))
        response.on('error', reject)
        response.on('end', () => resolve({ status: response.statusCode!, code: /NUXT_STRIPE_E\d{3}/.exec(answer)?.[0] }))
      })
      request.on('timeout', () => request.destroy(new Error('The webhook route did not answer within 60 seconds.')))
      request.on('error', reject)
      request.end(body)
    })
  }

  async function deliver(route: string, body: string, options: { source?: string, replay?: boolean }): Promise<DeliveryResult> {
    const headers = await sign(body, options.source)
    if (options.replay) headers['x-nuxt-stripe-replay'] = '1'
    // The settings can have changed while the server signed
    assertAllowed()

    const startedAt = Date.now()
    const { id } = JSON.parse(body) as { id: string }
    const { status, code } = await post(routePath(setup(), route), body, headers)
    if (status >= 300 && status < 400) throw new Error(`The webhook route answered with a redirect (${status}). It was not followed.`)

    // The report of the server takes another way than its answer and can arrive later
    for (let waited = 0; waited < 1000; waited += 50) {
      const entry = state.webhooks.find(entry => entry.id === id && entry.at >= startedAt)
      if (entry) return { status, outcome: entry.outcome, duration: entry.duration, code: entry.code ?? code, untrustedErrorText: entry.error }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    return { status, code }
  }

  return {
    assertAllowed,

    /** For the answers of the server */
    onMessage(message: StripeDevtoolsMessage) {
      if (message.kind === 'signed' || message.kind === 'answer') waiting.get(message.id)?.(message)
    },

    /** Something that needs a test key and can contact Stripe */
    async request(question: WithoutId<Exclude<Question, { kind: 'sign' }>>): Promise<Extract<Answer, { kind: 'answer' }>> {
      assertAllowed()
      const answer = await ask(question, 30_000)
      if (answer?.kind !== 'answer') throw new Error('The server did not answer within 30 seconds.')
      if (answer.error) throw new Error(redact(answer.error))
      assertAllowed()
      return answer
    },

    async replay(key: unknown): Promise<DeliveryResult> {
      assertAllowed()
      const entry = state.webhooks.find(entry => entry.key === key)
      const body = entry && state.body(entry.key)
      const route = entry && replayRoute(setup(), entry)
      if (!body || !route) throw new Error('This webhook cannot be sent again.')
      return deliver(route.route, body, { source: entry.source, replay: true })
    },

    async trigger(input: { type?: unknown, account?: unknown, path?: unknown }): Promise<DeliveryResult> {
      assertAllowed()
      const { type, account, path } = input
      if (typeof type !== 'string' || !/^[\w.[\]]{1,200}$/.test(type)) throw new Error('`type` has to be a Stripe event type, for example payment_intent.succeeded.')
      if (account !== undefined && !isAccountId(account)) throw new Error('`account` has to be an account id (acct_).')

      const routes = setup().routes.filter(({ exact }) => exact).map(({ route }) => route)
      if (!routes.length) throw new Error('No webhook route was found. Export `defineStripeWebhook()` from a file in server/api.')
      const list = `Webhook routes: ${routes.join(', ')}.`
      if (path === undefined && routes.length > 1) throw new Error(`There is more than one webhook route, so \`path\` is needed. ${list}`)
      const route = path === undefined ? routes[0]! : routes.find(route => route === path)
      if (!route) throw new Error(`\`path\` is not a webhook route. ${list}`)

      // Stripe names the account of these events in the object they are about
      const isAboutAccount = account && /^v2\.core\.account[.[]/.test(type)
      const event = mockStripeEvent(type as StripeWebhookEventType, isAboutAccount
        ? { object: { id: account, type: 'v2.core.account', url: `/v2/core/accounts/${account}` } }
        : { account })
      return deliver(route, JSON.stringify(event), {})
    },
  }
}

export type DevtoolsActions = ReturnType<typeof createActions>
