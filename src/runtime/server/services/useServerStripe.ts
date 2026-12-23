import Stripe from 'stripe'
import { useRuntimeConfig } from 'nitropack/runtime'

/**
 * The part of the H3 event that is used here. Structural on purpose: with `H3Event`, an event typed
 * by another h3 version in the project (hoisting, a second copy) is rejected by TypeScript.
 */
export interface StripeRequestEvent {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: Record<string, any>
}

/**
 * useServerStripe composable
 *
 * Initializes and returns a Stripe instance for server-side usage in Nuxt.
 * Implements singleton pattern per event context to avoid unnecessary re-initializations.
 *
 * @param {StripeRequestEvent} event - The H3 event object from the request handler
 * @returns {Stripe} - The Stripe server instance for the event context
 * @throws {Error} When no secret key is configured (NUXT_STRIPE_SECRET_KEY)
 * @throws {Error} When called without the H3 event of the current request
 */
export const useServerStripe = (event: StripeRequestEvent): Stripe => {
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
  const { secretKey, options } = useRuntimeConfig(event as Parameters<typeof useRuntimeConfig>[0]).stripe ?? {}

  // stripe-node would throw "Neither apiKey nor config.authenticator provided" here anyway;
  // throw an error that says what to configure instead
  if (!secretKey) {
    throw new Error('[@shooteger/nuxt-stripe] No secret key configured. Set NUXT_STRIPE_SECRET_KEY in your .env')
  }

  // @docs — https://stripe.com/docs/api/versioning
  const stripe = new Stripe(secretKey, options)

  // Store the initialized Stripe instance in the event context for future use
  event.context._stripe = stripe

  return stripe
}
