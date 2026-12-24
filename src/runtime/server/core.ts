import Stripe from 'stripe'
import { isWrongSecretKey } from '../utils/keys'
import { env } from './guard'

// Everything the server side does, without an import from a server runtime. Nuxt 5 (and Nuxt 4 with
// Nitro 3) runs the files in `services/` and `plugins/`, which import from `nuxt/server`. Nitro 2
// runs the ones in `legacy/`, which import from `nitropack/runtime`. Both only pass on the config.
// The startup check is in guard.ts.

/**
 * The part of the request event that is used here. Structural on purpose: with `H3Event`, an event
 * typed by another h3 version (a second copy in the project, `nuxt/server`) is rejected by TypeScript.
 */
export interface StripeRequestEvent {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: Record<string, any>
}

type StripeOptions = ConstructorParameters<typeof Stripe>[1]

interface PrivateStripeConfig {
  secretKey?: string
  options?: StripeOptions
}

/**
 * Returns the Stripe instance of a request, created on the first call and cached on the event.
 * `readConfig` is only called when there is no instance yet.
 */
export function resolveStripe(event: StripeRequestEvent, readConfig: () => unknown): Stripe {
  // The instance is cached on the event, so there is nothing to work with outside a request
  // (Nitro plugins, tasks) or when the handler forgot to pass its event on
  if (!event || typeof event !== 'object' || !event.context) {
    throw new Error('[@shooteger/nuxt-stripe] useServerStripe(event) needs the H3 event of the current request. Pass the `event` of your event handler.')
  }

  // Return existing instance if already initialized in event context
  if (event.context._stripe) {
    return event.context._stripe
  }

  // `stripe` is missing when the module is not in `modules` (e.g. the runtime was imported by path)
  const { secretKey, options } = ((readConfig() as { stripe?: unknown } | undefined)?.stripe ?? {}) as PrivateStripeConfig

  // stripe-node would throw "Neither apiKey nor config.authenticator provided" here anyway;
  // throw an error that says what to configure instead
  if (!secretKey) {
    throw new Error(env('NUXT_STRIPE_KEY')
      ? '[@shooteger/nuxt-stripe] No secret key configured. NUXT_STRIPE_KEY is set, but it is no longer read: rename it to NUXT_STRIPE_SECRET_KEY.'
      : '[@shooteger/nuxt-stripe] No secret key configured. Set NUXT_STRIPE_SECRET_KEY in your .env')
  }

  if (isWrongSecretKey(secretKey)) {
    throw new Error('[@shooteger/nuxt-stripe] The configured secret key is a publishable key (pk_...) or a webhook secret (whsec_...). Stripe rejects every request made with it. Set NUXT_STRIPE_SECRET_KEY to your secret key (sk_... or rk_...).')
  }

  // @docs — https://stripe.com/docs/api/versioning
  const stripe = new Stripe(secretKey, options)

  // Store the initialized Stripe instance in the event context for future use
  event.context._stripe = stripe

  return stripe
}
