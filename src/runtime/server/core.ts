import Stripe from 'stripe'
import { NuxtStripeError } from '../errors'
import type { StripeRequestEvent } from '../types'
import { isWrongSecretKey } from '../utils/keys'
import { env } from './guard'

// Everything the server side does, without an import from a server runtime. Nuxt 5 (and Nuxt 4 with
// Nitro 3) runs the files in `services/`, which import from `nuxt/server`. Nitro 2 runs the ones in
// `legacy/`, which import from `nitropack/runtime`. Both only pass on the config.
// The startup check is in guard.ts.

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
    throw new NuxtStripeError('NUXT_STRIPE_E003')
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
    throw new NuxtStripeError('NUXT_STRIPE_E001', env('NUXT_STRIPE_KEY') ? { 'no longer read': 'NUXT_STRIPE_KEY' } : undefined)
  }

  if (isWrongSecretKey(secretKey)) {
    throw new NuxtStripeError('NUXT_STRIPE_E002')
  }

  // @docs — https://stripe.com/docs/api/versioning
  const stripe = new Stripe(secretKey, options)

  // Store the initialized Stripe instance in the event context for future use
  event.context._stripe = stripe

  return stripe
}
