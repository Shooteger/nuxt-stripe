import type Stripe from 'stripe'
import { useRuntimeConfig } from 'nitropack/runtime'
import { resolveStripe } from '../core'
import type { StripeRequestEvent } from '../core'

export type { StripeRequestEvent }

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
export const useServerStripe = (event: StripeRequestEvent): Stripe =>
  resolveStripe(event, () => useRuntimeConfig(event as Parameters<typeof useRuntimeConfig>[0]))
