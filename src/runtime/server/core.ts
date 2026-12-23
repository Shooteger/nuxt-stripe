import Stripe from 'stripe'
import { findSecret } from '../utils/secretKey'

// Everything the server side does, without an import from a server runtime. Nuxt 5 (and Nuxt 4 with
// Nitro 3) runs the files in `services/` and `plugins/`, which import from `nuxt/server`. Nitro 2
// runs the ones in `legacy/`, which import from `nitropack/runtime`. Both only pass on the config.

/**
 * The part of the request event that is used here. Structural on purpose: with `H3Event`, an event
 * typed by another h3 version (a second copy in the project, `nuxt/server`) is rejected by TypeScript.
 */
export interface StripeRequestEvent {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: Record<string, any>
}

type StripeOptions = ConstructorParameters<typeof Stripe>[1]

interface RuntimeConfigLike {
  stripe?: unknown
  public?: unknown
}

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
  const { secretKey, options } = ((readConfig() as RuntimeConfigLike | undefined)?.stripe ?? {}) as PrivateStripeConfig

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

/**
 * Checks the runtime config when the server starts.
 *
 * The module refuses to build with a secret in its public config, but NUXT_PUBLIC_STRIPE_* is only
 * applied when the server starts. The public runtime config is rendered into every HTML response,
 * so throw instead of serving a secret key (e.g. when the two env variables were swapped on the
 * host).
 */
export function guardRuntimeConfig(config: unknown): void {
  const { public: publicConfig } = (config ?? {}) as RuntimeConfigLike
  const publicStripe = (publicConfig as { stripe?: unknown } | undefined)?.stripe

  const path = findSecret(publicStripe)
  if (path !== undefined) {
    const source = path === 'publishableKey' ? 'NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY' : `runtimeConfig.public.stripe.${path}`
    throw new Error(`[@shooteger/nuxt-stripe] ${source} is a secret key (sk_... / rk_... / whsec_...). It would be sent to every visitor, so the server refuses to run with it. Only your publishable key (pk_...) belongs there, put the secret key in NUXT_STRIPE_SECRET_KEY.`)
  }
}
