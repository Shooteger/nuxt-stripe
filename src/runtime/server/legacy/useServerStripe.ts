import type Stripe from 'stripe'
import { useRuntimeConfig } from 'nitropack/runtime'
import type { StripeAccountScope, StripeRequestEvent } from '../../types'
import { resolveStripe } from '../core'

/**
 * useServerStripe composable
 *
 * Initializes and returns a Stripe instance for server-side usage in Nuxt.
 * Implements singleton pattern per event context to avoid unnecessary re-initializations.
 *
 * @param {StripeRequestEvent} event - The H3 event object from the request handler
 * @returns {Stripe} - The Stripe server instance for the event context
 * @throws {Error} When no secret key is configured (NUXT_STRIPE_SECRET_KEY)
 * @throws {Error} When the configured key is not a secret key (pk_... / whsec_...)
 * @throws {Error} When called without the H3 event of the current request
 */
export function useServerStripe(event: StripeRequestEvent): Stripe
// Not one signature with an optional scope: `undefined` has to be a type error
// eslint-disable-next-line @typescript-eslint/unified-signatures
export function useServerStripe(event: StripeRequestEvent, scope: StripeAccountScope): Stripe
export function useServerStripe(event: StripeRequestEvent, ...scope: [StripeAccountScope?]): Stripe {
  // Not ignored: the request would run on the platform account
  if (scope.length) throw new Error('not implemented')
  return resolveStripe(event, () => useRuntimeConfig(event as Parameters<typeof useRuntimeConfig>[0]))
}
