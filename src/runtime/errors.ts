import { redactSecrets } from './utils/secretKey'

type Texts<Kind extends string> = Record<`NUXT_STRIPE_${Kind}${number}`, { cause: string, fix: string }>

// The texts have no period at the end. A code is never reused for another meaning.

/** `B`: module setup, `E`: server */
const SETUP_AND_SERVER = {
  NUXT_STRIPE_B001: {
    cause: 'A secret (sk_, rk_ or whsec_) is in the public config, which is sent to every visitor',
    fix: 'Move it to `stripe.server` or NUXT_STRIPE_SECRET_KEY and roll the key. Only the publishable key (pk_) belongs in `stripe.client`',
  },
  NUXT_STRIPE_B002: {
    cause: '`stripe.server.secretKey` is a publishable key (pk_) or a webhook secret (whsec_), or has quotes or other text around it',
    fix: 'Use your secret key (sk_) or a restricted key (rk_), or leave it out and set NUXT_STRIPE_SECRET_KEY',
  },
  NUXT_STRIPE_B003: {
    cause: 'The secret key and the publishable key have different modes, so payments will fail',
    fix: 'Use two test keys or two live keys',
  },
  NUXT_STRIPE_B004: {
    cause: '`stripe.server.options` has values that cannot be passed through the runtime config, they are dropped',
    fix: 'Create the client yourself with `new Stripe(key, options)` if you need them',
  },
  NUXT_STRIPE_B005: {
    cause: 'The option name `key` was removed',
    fix: 'Rename it to `secretKey` (server, NUXT_STRIPE_SECRET_KEY) or `publishableKey` (client, NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)',
  },
  NUXT_STRIPE_B006: {
    cause: '`stripe.client.manualClientLoad` is deprecated and will be removed in 5.0',
    fix: 'Use `stripe.client.load: \'manual\'` instead of `true`, and remove `false`',
  },
  NUXT_STRIPE_B007: {
    cause: '`stripe.server.options` must not contain a connected account, every request of the platform would run on it',
    fix: 'Use `useServerStripe(event, { stripeAccount })`',
  },
  NUXT_STRIPE_B008: {
    cause: 'An entry of `stripe.server.webhookSecrets` is not valid',
    fix: 'Use the signing secret (whsec_) of the endpoint as value, and a name of letters and digits that starts with a lowercase letter',
  },
  NUXT_STRIPE_B009: {
    cause: 'A webhook route is blocked by nuxt-security or nuxt-csurf',
    fix: 'Copy the snippet to your nuxt.config, or set `stripe.security: \'auto\'`',
  },
  NUXT_STRIPE_B010: {
    cause: 'An installed Stripe package is too old for this module',
    fix: 'Update it, or stay on version 3 of this module',
  },
  NUXT_STRIPE_B011: {
    cause: '`stripe.client.publishableKey` is not a publishable key (pk_), and it is sent to every visitor',
    fix: 'Use your publishable key (pk_) without anything around it, or leave it out and set NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY',
  },
  NUXT_STRIPE_B012: {
    cause: 'An installed Stripe package is newer than the versions this module is tested with. It can work, nothing is blocked',
    fix: 'Test your payments, and look for an update of this module',
  },

  NUXT_STRIPE_E001: {
    cause: 'No secret key is configured',
    fix: 'Set NUXT_STRIPE_SECRET_KEY',
  },
  NUXT_STRIPE_E002: {
    cause: 'The configured secret key is a publishable key (pk_) or a webhook secret (whsec_), or has quotes or other text around it',
    fix: 'Set NUXT_STRIPE_SECRET_KEY to your secret key (sk_) or a restricted key (rk_), without anything around it',
  },
  NUXT_STRIPE_E003: {
    cause: '`useServerStripe` was called without the event of the current request',
    fix: 'Pass the `event` of your event handler, or use `createServerStripe()` outside of a request',
  },
  NUXT_STRIPE_E004: {
    cause: '`stripeAccount` was passed, but it is empty or not an account id (acct_)',
    fix: 'Load the account id first. Leave the second argument out to use the platform account',
  },
  NUXT_STRIPE_E005: {
    cause: 'A request tried to use another account or another secret key than the one of its client, nothing was sent',
    fix: 'Create a client for that account with `useServerStripe(event, { stripeAccount })`',
  },
  NUXT_STRIPE_E006: {
    cause: 'A secret (sk_, rk_ or whsec_) is in the public runtime config, so the server refuses to run',
    fix: 'Put your publishable key (pk_) in NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY and the secret key in NUXT_STRIPE_SECRET_KEY, and roll the secret key',
  },
  NUXT_STRIPE_E007: {
    cause: 'The secret key and the publishable key have different modes, so payments will fail',
    fix: 'Use two test keys or two live keys',
  },
  NUXT_STRIPE_E008: {
    cause: 'An old environment variable is set, but it is no longer read',
    fix: 'Rename it',
  },
  NUXT_STRIPE_E010: {
    cause: 'There is no usable webhook secret for this route',
    fix: 'Set NUXT_STRIPE_WEBHOOK_SECRETS_<NAME>. With more than one secret, name the ones of this route in `secrets`',
  },
  NUXT_STRIPE_E011: {
    cause: 'The webhook signature is missing, wrong or older than 300 seconds',
    fix: 'Check the signing secret of the endpoint and the clock of the server, and that nothing reads the body before',
  },
  NUXT_STRIPE_E012: {
    cause: 'The signed webhook body is not a Stripe event',
    fix: 'Point only Stripe event destinations to this route',
  },
  NUXT_STRIPE_E013: {
    cause: 'The event and the secret key have different modes, the event is skipped',
    fix: 'Nothing to do on a live Connect endpoint, Stripe sends it test events too. Otherwise check NUXT_STRIPE_SECRET_KEY',
  },
  NUXT_STRIPE_E014: {
    cause: 'The event store failed',
    fix: 'See the cause below',
  },
  NUXT_STRIPE_E015: {
    cause: 'A webhook handler threw an error',
    fix: 'See the cause below',
  },
  NUXT_STRIPE_E016: {
    cause: 'The account of this event is not known, so there is no client for it',
    fix: 'Read the account with `event.fetchEvent()`, or use `platform` on purpose',
  },
  NUXT_STRIPE_E017: {
    cause: 'Thin events need stripe 22.0.2 or newer on this runtime',
    fix: 'Update stripe',
  },
  NUXT_STRIPE_E018: {
    cause: 'The webhook body is larger than 2 MiB',
    fix: 'Point only Stripe to this route',
  },
  NUXT_STRIPE_E019: {
    cause: 'A request pointed to another host than the configured one, nothing was sent',
    fix: 'Do not build requests from input. Another host belongs in `stripe.server.options.host`',
  },
  NUXT_STRIPE_E020: {
    cause: '`returnUrl` or `refreshUrl` is not an absolute https URL, or contains a user name',
    fix: 'Pass a fixed absolute URL',
  },
  NUXT_STRIPE_E021: {
    cause: '`authorize` returned no account id',
    fix: 'Return the account of the signed-in user, or throw a 403',
  },
  NUXT_STRIPE_E022: {
    cause: 'The v2 account was read without the fields that are needed here',
    fix: 'Use `stripe.v2.core.accounts.retrieve(id, { include: [\'requirements\', \'configuration.merchant\', \'configuration.recipient\'] })`. `event.fetchRelatedObject()` is not enough',
  },
  NUXT_STRIPE_E023: {
    cause: 'Stripe refused to create the account session',
    fix: 'See the cause below',
  },
  NUXT_STRIPE_E024: {
    cause: '`authorize` or `components` threw something that is not an HTTP error',
    fix: 'See the cause below. Use `createError` for 401 and 403',
  },
  NUXT_STRIPE_E025: {
    cause: 'A Stripe client was created while the files of the server were still loading',
    fix: 'Call `createServerStripe()` inside of a function, not at the top level of a file',
  },
  NUXT_STRIPE_E026: {
    cause: 'The publishable key of the public runtime config is not a publishable key (pk_). It is sent to every visitor, so the server refuses to run',
    fix: 'Set NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY to your publishable key (pk_), without quotes or other text around it',
  },
} satisfies Texts<'B' | 'E'>

/** `C`: browser */
const BROWSER = {
  NUXT_STRIPE_C001: {
    cause: 'No publishable key is configured',
    fix: 'Set NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY',
  },
  NUXT_STRIPE_C002: {
    cause: 'Stripe.js could not be loaded (offline, ad blocker or Content Security Policy)',
    fix: 'Offer `retry()`, and allow https://js.stripe.com in the Content Security Policy',
  },
  NUXT_STRIPE_C003: {
    cause: 'A secret key was passed as publishable key',
    fix: 'Use the publishable key (pk_) in the browser and roll the secret key',
  },
  NUXT_STRIPE_C004: {
    cause: '`stripeAccount` was passed, but it is empty or not an account id (acct_)',
    fix: 'Wait until the account id is loaded',
  },
  NUXT_STRIPE_C005: {
    cause: '@stripe/stripe-js is not installed',
    fix: 'Install it',
  },
  NUXT_STRIPE_C006: {
    cause: '`clientSecret` does not belong to a PaymentIntent (pi_) or a SetupIntent (seti_)',
    fix: 'For a Checkout Session (cs_) use `stripe.value.createEmbeddedCheckoutPage({ clientSecret })` or `stripe.value.initCheckoutElementsSdk({ clientSecret })` from `useClientStripe()`',
  },
  NUXT_STRIPE_C007: {
    cause: '`confirm()` was called before `status` was `ready`, or the form was replaced before the payment started',
    fix: 'Disable the button until then, and do not change the client secret or the account in `beforeConfirm`',
  },
  NUXT_STRIPE_C008: {
    cause: 'The Payment Element could not be loaded',
    fix: 'See the cause. Often the client secret belongs to another account, or the payment is already completed',
  },
  NUXT_STRIPE_C009: {
    cause: '`confirm()` was called without a valid `returnUrl`, for example as `@click="confirm"`',
    fix: 'Use `confirm({ returnUrl: \'/checkout/done\' })`',
  },
  NUXT_STRIPE_C010: {
    cause: 'The publishable key is not a publishable key (pk_), Stripe.js is not loaded',
    fix: 'Use the publishable key (pk_) of your Stripe account, without anything around it',
  },
} satisfies Texts<'C'>

/** Every error and warning of this module. The browser does not get the texts it can never show */
export const ERRORS = { ...(import.meta.client ? {} as typeof SETUP_AND_SERVER : SETUP_AND_SERVER), ...BROWSER }

export type StripeErrorCode = keyof typeof ERRORS

/** A warning of the module setup, as it was logged */
export interface StripeWarning {
  code: StripeErrorCode
  message: string
}

/**
 * `details` is printed as it is: account ids, field and variable names are fine, a key, a signing
 * secret or a payload is not.
 */
export function formatStripeMessage(code: StripeErrorCode, details?: Record<string, string>): string {
  return `[@shooteger/nuxt-stripe] ${stripeMessage(code, details)}`
}

/** The same without the name of the module, for a logger that adds it */
export function stripeMessage(code: StripeErrorCode, details: Record<string, string> = {}): string {
  const { cause, fix } = ERRORS[code]
  const list = Object.entries(details).map(([name, value]) => `${name}: ${value}`).join(', ')
  return `${code}: ${cause}${list && ` (${list})`}. Fix: ${fix}.`
}

// No `statusCode`, `statusMessage` or `data`: h3 copies those from a thrown error into the response
export class NuxtStripeError extends Error {
  override readonly name = 'NuxtStripeError'
  readonly code: StripeErrorCode
  readonly fix: string

  constructor(code: StripeErrorCode, details?: Record<string, string>, options?: { cause?: unknown }) {
    super(formatStripeMessage(code, details), options)
    this.code = code
    this.fix = ERRORS[code].fix
  }
}

const MAX_CAUSES = 3

function describe(error: unknown, causes: number): string {
  if (error === null || typeof error !== 'object') return String(error)

  const { name, message, code, type, statusCode, requestId, stack, cause } = error as Record<string, unknown>
  const details = Object.entries({ code, type, statusCode, requestId })
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .map(([field, value]) => `${field}: ${value}`)
    .join(', ')
  const title = [name, message].filter(value => value && typeof value === 'string').join(': ') || 'Unknown error'
  // Without the first lines, they repeat the message
  const frames = typeof stack === 'string' ? stack.split('\n').filter(line => /^\s+at /.test(line)) : []

  const text = [details ? `${title} (${details})` : title, ...frames].join('\n')
  return cause === undefined || causes === 0 ? text : `${text}\n  Cause: ${describe(cause, causes - 1)}`
}

/**
 * One text for logs, for every error that does not come from this module. Never log the error
 * itself: a Stripe error carries the webhook body or the PaymentIntent with its client secret.
 */
export function describeCause(error: unknown): string {
  return redactSecrets(describe(error, MAX_CAUSES))
}
