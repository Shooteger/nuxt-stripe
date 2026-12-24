import Stripe from 'stripe'
import { formatStripeMessage, NuxtStripeError } from '../errors'
import type { StripeErrorCode } from '../errors'
import type { StripeAccountScope, StripeRequestEvent, StripeRequestHook } from '../types'
import { isWrongSecretKey } from '../utils/keys'
import { stableStringify } from '../utils/stable'
import type { ServerAdapter } from './adapter'
import { devtoolsSink } from './core'
import type { PrivateStripeConfig, StripeOptions } from './core'
import { env } from './guard'

type HttpClient = NonNullable<StripeOptions['httpClient']>
type HttpResponse = Awaited<ReturnType<HttpClient['makeRequest']>>

export function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && /^acct_\w+$/.test(value)
}

/** `stripe` is missing when the module is not in `modules` (e.g. the runtime was imported by path) */
export function stripeConfig(adapter: ServerAdapter, event?: StripeRequestEvent): PrivateStripeConfig {
  return (adapter.config(event) as { stripe?: PrivateStripeConfig } | undefined)?.stripe ?? {}
}

// One client per key and options for the whole process. The key can differ between events (bindings
// on Cloudflare) and can be rotated, so the number of clients is limited.
const MAX_CLIENTS = 10
const platformClients = new Map<string, Stripe>()

/** The client of the platform account, one per process for each key and options */
export function platformClient(adapter: ServerAdapter, event?: StripeRequestEvent): Stripe {
  const config = stripeConfig(adapter, event)
  const id = `${config.secretKey}\n${stableStringify(config.options ?? {})}`

  const existing = platformClients.get(id)
  if (existing) {
    // The first entry is always the one that was not used for the longest time
    platformClients.delete(id)
    platformClients.set(id, existing)
    return existing
  }

  const stripe = createClient(adapter, config, undefined)
  platformClients.set(id, stripe)
  if (platformClients.size > MAX_CLIENTS) platformClients.delete(platformClients.keys().next().value!)
  adapter.callHookSync('stripe:client', { stripe, stripeAccount: undefined })
  return stripe
}

/** A client that can only send requests for `account`. Not cached: it is cheap, and a cache would grow with the accounts */
export function accountClient(adapter: ServerAdapter, event: StripeRequestEvent | undefined, account: unknown): Stripe {
  if (!isAccountId(account)) throw new NuxtStripeError('NUXT_STRIPE_E004')
  const stripe = createClient(adapter, stripeConfig(adapter, event), account)
  adapter.callHookSync('stripe:client', { stripe, stripeAccount: account })
  return stripe
}

/**
 * `scope` are the arguments after the event. Their number decides, not the value: an account that
 * is `undefined` by mistake must not become the platform account.
 */
export function scopedClient(adapter: ServerAdapter, event: StripeRequestEvent | undefined, scope: [StripeAccountScope?]): Stripe {
  return scope.length ? accountClient(adapter, event, scope[0]?.stripeAccount) : platformClient(adapter, event)
}

/** The same for a function that needs the event of the current request */
export function requestClient(adapter: ServerAdapter, event: StripeRequestEvent, scope: [StripeAccountScope?]): Stripe {
  if (!event || typeof event !== 'object' || !event.context) throw new NuxtStripeError('NUXT_STRIPE_E003')
  return scopedClient(adapter, event, scope)
}

function createClient(adapter: ServerAdapter, { secretKey, options }: PrivateStripeConfig, account: string | undefined): Stripe {
  if (!secretKey) {
    throw new NuxtStripeError('NUXT_STRIPE_E001', env('NUXT_STRIPE_KEY') ? { 'no longer read': 'NUXT_STRIPE_KEY' } : undefined)
  }
  if (isWrongSecretKey(secretKey)) throw new NuxtStripeError('NUXT_STRIPE_E002')

  const httpClient = guardedHttpClient(account, (request) => {
    void adapter.callHook('stripe:request', request)
    devtoolsSink()?.({ v: 1, kind: 'request', at: Date.now(), ...request })
  })
  return new Stripe(secretKey, { ...options, ...(account && { stripeAccount: account }), httpClient })
}

/**
 * The last point before the network, which request options, headers and every method of the SDK pass.
 * `locked` is the only account this client may use, `undefined` for the platform client.
 */
function guardedHttpClient(locked: string | undefined, report: (request: StripeRequestHook) => void): HttpClient {
  const inner = defaultHttpClient()
  return {
    getClientName: () => inner.getClientName(),
    async makeRequest(...args) {
      const [host, , path, method, headers, body] = args
      const start = Date.now()
      const code = findViolation(locked, host, path, headers, body)

      let response: HttpResponse | undefined
      try {
        response = code ? blockedResponse(code) : await inner.makeRequest(...args)
        return response
      }
      finally {
        report({
          method,
          path: path.split('?')[0]!,
          status: code ? 0 : response?.getStatusCode() ?? 0,
          requestId: response?.getHeaders()['request-id'] as string | undefined,
          elapsed: Date.now() - start,
          stripeAccount: headerValues(headers, 'stripe-account')[0] ?? headerValues(headers, 'stripe-context')[0],
        })
      }
    },
  }
}

function defaultHttpClient(): HttpClient {
  try {
    return Stripe.createNodeHttpClient() as HttpClient
  }
  catch {
    // The build of the SDK for edge runtimes
    return Stripe.createFetchHttpClient() as HttpClient
  }
}

function headerValues(headers: object, name: string): string[] {
  return Object.entries(headers)
    .filter(([key]) => key.toLowerCase() === name)
    .flatMap(([, value]) => value as unknown)
    .filter(Boolean)
    .map(String)
}

// `customers.retrieve(id, { stripeAccount })`: up to stripe 20 this is a request option, later
// versions send it as a parameter, and the request runs on the account of the client instead
const ACCOUNT_PARAM = /(?:^|[?&])stripe(?:Account|Context)(?:=|%5B|\[)/

function hasAccountParam(body: unknown): boolean {
  if (typeof body !== 'string') return false
  // Version 2 of the API takes JSON. The values of a form are encoded, so it never starts like this
  if (!body.startsWith('{')) return ACCOUNT_PARAM.test(body)
  const params = JSON.parse(body)
  return 'stripeAccount' in params || 'stripeContext' in params
}

function staysOnHost(host: string, path: string): boolean {
  try {
    const base = `https://${host}`
    return path.startsWith('/') && new URL(path, base).host === new URL(base).host
  }
  catch {
    return false
  }
}

function findViolation(locked: string | undefined, host: string, path: string, headers: object, body: unknown): StripeErrorCode | undefined {
  if (!staysOnHost(host, path)) return 'NUXT_STRIPE_E019'
  if (ACCOUNT_PARAM.test(path) || hasAccountParam(body)) return 'NUXT_STRIPE_E005'
  if (!locked) return undefined

  const accounts = headerValues(headers, 'stripe-account')
  const isLocked = accounts.length === 1 && accounts[0] === locked && !headerValues(headers, 'stripe-context').length
  return isLocked ? undefined : 'NUXT_STRIPE_E005'
}

// An answer and not an error: the SDK retries errors and hides their reason, and version 20 turns
// one that is thrown here into an unhandled rejection
function blockedResponse(code: StripeErrorCode): HttpResponse {
  const body = { error: { type: 'invalid_request_error', code, message: formatStripeMessage(code) } }
  return {
    getStatusCode: () => 400,
    getHeaders: () => ({ 'stripe-should-retry': 'false' }),
    getRawResponse: () => body,
    toStream: () => null,
    toJSON: async () => body,
  } as HttpResponse
}
