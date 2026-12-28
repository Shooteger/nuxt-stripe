import Stripe from 'stripe'
import { formatStripeMessage, NuxtStripeError } from '../errors'
import type { StripeErrorCode } from '../errors'
import type { StripeAccountScope, StripeRequestEvent, StripeRequestHook } from '../types'
import { isAccountId, isWrongSecretKey } from '../utils/keys'
import { stableStringify } from '../utils/stable'
import type { ServerAdapter } from './adapter'
import { devtoolsSink } from './core'
import type { PrivateStripeConfig, StripeOptions } from './core'
import { env } from './guard'

type HttpClient = NonNullable<StripeOptions['httpClient']>
type HttpResponse = Awaited<ReturnType<HttpClient['makeRequest']>>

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
  try {
    adapter.callHookSync('stripe:client', { stripe, stripeAccount: undefined })
  }
  catch (error) {
    // Otherwise the next call would get this client, which no hook has seen
    platformClients.delete(id)
    throw error
  }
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

  const scope: ClientScope = { account, host: options?.host, authorization: `Bearer ${secretKey}` }
  const httpClient = guardedHttpClient(scope, (request) => {
    void adapter.callHook('stripe:request', request)
    devtoolsSink()?.({ v: 1, kind: 'request', at: Date.now(), ...request })
  })
  return new Stripe(secretKey, { ...options, ...(account && { stripeAccount: account }), httpClient })
}

/** What the requests of one client may do */
interface ClientScope {
  /** The only account of this client, `undefined` for the platform client */
  account: string | undefined
  /** `stripe.server.options.host` */
  host: string | undefined
  /** The header of the configured secret key */
  authorization: string
}

/**
 * The last point before the network, which request options, headers and every method of the SDK pass.
 * `host` and `apiKey` of a single request are refused for every client, `stripeAccount` and
 * `stripeContext` for the client of an account. The platform client needs them: the SDK loads the
 * data of a thin event with the context of that event.
 */
function guardedHttpClient(scope: ClientScope, report: (request: StripeRequestHook) => void): HttpClient {
  const inner = defaultHttpClient()
  return {
    getClientName: () => inner.getClientName(),
    async makeRequest(...args) {
      const [host, , path, method, headers, body] = args
      const start = Date.now()
      const code = findViolation(scope, host, path, headers, body)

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

function staysOnHost(path: string): boolean {
  const base = 'https://stripe.invalid'
  return path.startsWith('/') && URL.canParse(path, base) && new URL(path, base).origin === base
}

// The hosts that the SDK chooses itself: api.stripe.com, files.stripe.com for uploads,
// connect.stripe.com for OAuth. Only the characters of a host name: the fetch client builds a URL
// from it, and `evil.example/.stripe.com` would be another host
const STRIPE_HOST = /^(?:[a-z0-9-]+\.)+stripe\.com$/i

function isKnownHost(host: unknown, configured: string | undefined): boolean {
  return typeof host === 'string' && (host === configured || STRIPE_HOST.test(host))
}

function findViolation(scope: ClientScope, host: unknown, path: string, headers: object, body: unknown): StripeErrorCode | undefined {
  if (!isKnownHost(host, scope.host) || !staysOnHost(path)) return 'NUXT_STRIPE_E019'
  if (ACCOUNT_PARAM.test(path) || hasAccountParam(body)) return 'NUXT_STRIPE_E005'

  // `apiKey` of a single request, or an Authorization header: the key of another Stripe account
  const keys = headerValues(headers, 'authorization')
  if (keys.length !== 1 || keys[0] !== scope.authorization) return 'NUXT_STRIPE_E005'

  if (!scope.account) return undefined

  const accounts = headerValues(headers, 'stripe-account')
  const isLocked = accounts.length === 1 && accounts[0] === scope.account && !headerValues(headers, 'stripe-context').length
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
