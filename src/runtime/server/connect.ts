import type Stripe from 'stripe'
import { describeCause, formatStripeMessage, NuxtStripeError } from '../errors'
import type { StripeErrorCode } from '../errors'
import type { StripeRequestEvent } from '../types'
import { keyMode } from '../utils/keys'
import type { ServerAdapter } from './adapter'
import { isAccountId, platformClient } from './client'

export interface StripeOnboardingLinkOptions {
  /** From the record of the signed-in user, never from the body, the query or `refreshUrl` */
  account: string
  /** Absolute https URL. A constant or built from a configured site URL, never from a query parameter */
  returnUrl: string
  /**
   * Absolute https URL of a page that Stripe opens when the link has expired. It checks the login
   * and requests a new link by POST
   */
  refreshUrl: string
  collectionOptions?: Stripe.AccountLinkCreateParams['collection_options']
}

type Components = Stripe.AccountSessionCreateParams['components']

export interface StripeAccountSessionOptions<E = StripeRequestEvent> {
  /** Returns the account of the signed-in user, or throws an error made by `createError` */
  authorize: (event: E) => string | Promise<string>
  /** An object is the same for every caller. Use a function when only some users may refund or change payout details */
  components: Components | ((event: E, account: string) => Components | Promise<Components>)
}

// Relative paths are refused on purpose: the origin would come from the `Host` header of the visitor
function checkUrl(name: string, value: string, allowHttp: boolean): string {
  const url = /^https?:\/\//i.test(value) && URL.canParse(value) ? new URL(value) : undefined
  if (!url || url.username || url.password || (url.protocol === 'http:' && !allowHttp)) {
    throw new NuxtStripeError('NUXT_STRIPE_E020', { option: name })
  }
  return url.href
}

export async function onboardingLink(
  adapter: ServerAdapter,
  event: StripeRequestEvent,
  { account, returnUrl, refreshUrl, collectionOptions }: StripeOnboardingLinkOptions,
): Promise<{ url: string, expiresAt: Date }> {
  if (!isAccountId(account)) throw new NuxtStripeError('NUXT_STRIPE_E004', { option: 'account' })

  const { stripe: config } = adapter.config(event) as { stripe?: { secretKey?: string } }
  const allowHttp = keyMode(config?.secretKey) !== 'live'

  const link = await platformClient(adapter, event).accountLinks.create({
    type: 'account_onboarding',
    account,
    return_url: checkUrl('returnUrl', returnUrl, allowHttp),
    refresh_url: checkUrl('refreshUrl', refreshUrl, allowHttp),
    collection_options: collectionOptions,
  })
  return { url: link.url, expiresAt: new Date(link.expires_at * 1000) }
}

function reply(status: number, body?: { clientSecret: string } | { code: StripeErrorCode }): Response {
  return new Response(body && JSON.stringify(body), {
    status,
    headers: { 'cache-control': 'no-store', ...body && { 'content-type': 'application/json' }, ...status === 405 && { allow: 'POST' } },
  })
}

function fail(status: number, code: StripeErrorCode, error?: unknown): Response {
  console.error(error === undefined ? formatStripeMessage(code) : `${formatStripeMessage(code)}\n${describeCause(error)}`)
  return reply(status, { code })
}

export async function handleStripeAccountSession<E extends StripeRequestEvent>(
  adapter: ServerAdapter<E>,
  { authorize, components }: StripeAccountSessionOptions<E>,
  event: E,
): Promise<Response> {
  if (adapter.method(event) !== 'POST') return reply(405)

  let account: string
  let allowed: Components
  try {
    account = await authorize(event)
    if (!isAccountId(account)) return fail(403, 'NUXT_STRIPE_E021')
    allowed = typeof components === 'function' ? await components(event, account) : components
  }
  catch (error) {
    if (adapter.isHttpError(error)) throw error
    return fail(500, 'NUXT_STRIPE_E024', error)
  }

  const stripe = platformClient(adapter as ServerAdapter, event)
  try {
    const session = await stripe.accountSessions.create({ account, components: allowed })
    return reply(200, { clientSecret: session.client_secret })
  }
  // Not passed on: h3 takes over the `statusCode`, so a wrong API key would look like a logged-out user
  catch (error) {
    return fail(502, 'NUXT_STRIPE_E023', error)
  }
}
