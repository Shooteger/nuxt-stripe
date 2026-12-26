import { formatStripeMessage, NuxtStripeError } from '../errors'
import { isPublishableKey, isWrongSecretKey, modeMismatch } from '../utils/keys'
import { findPublicSecret } from '../utils/secretKey'

// Must not import `stripe`: this runs on every server start, also for apps and cold starts that
// never call Stripe

interface RuntimeConfigLike {
  stripe?: { secretKey?: unknown }
  public?: { stripe?: { publishableKey?: unknown } }
}

// Not every runtime has `process` (edge workers)
export function env(name: string): string | undefined {
  return typeof process === 'undefined' ? undefined : process.env?.[name]
}

/**
 * Throws when there is a secret in the public runtime config, or anything else than a publishable
 * key in its place.
 *
 * The module refuses to build with one, but NUXT_PUBLIC_* variables are only applied by the running
 * server. The public runtime config is rendered into every HTML response, so throw instead of
 * serving a secret key (e.g. when the two env variables were swapped on the host).
 */
export function assertNoPublicSecret(config: unknown): void {
  const publicConfig = (config as RuntimeConfigLike | undefined)?.public
  const path = findPublicSecret(publicConfig)
  if (path !== undefined) {
    const source = path === 'stripe.publishableKey' ? 'NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY' : `runtimeConfig.public.${path}`
    throw new NuxtStripeError('NUXT_STRIPE_E006', { found: source })
  }

  // A secret of a kind that the check above does not know would be rendered into every page
  const publishableKey = publicConfig?.stripe?.publishableKey
  if (publishableKey && !isPublishableKey(publishableKey)) throw new NuxtStripeError('NUXT_STRIPE_E026')
}

// The guard is registered twice (see src/module.ts), but its warnings are only needed once. Not a
// module variable: on Nuxt 5 the renderer is bundled separately and has its own copy of this file.
const WARNED = Symbol.for('@shooteger/nuxt-stripe:warned')

/**
 * Checks the runtime config when the server starts. Problems that expose nothing are only logged:
 * they must not take the whole site down.
 */
export function guardRuntimeConfig(config: unknown): void {
  assertNoPublicSecret(config)

  const state = globalThis as { [WARNED]?: boolean }
  if (state[WARNED]) return
  state[WARNED] = true

  const { stripe, public: publicConfig } = (config ?? {}) as RuntimeConfigLike
  const secretKey = stripe?.secretKey
  const publishableKey = publicConfig?.stripe?.publishableKey
  if (isWrongSecretKey(secretKey)) {
    console.error(formatStripeMessage('NUXT_STRIPE_E002'))
  }

  const mismatch = modeMismatch(secretKey, publishableKey)
  if (mismatch) console.warn(formatStripeMessage('NUXT_STRIPE_E007', mismatch))

  // Names used by v1 and @unlok-co/nuxt-stripe. Only when the key is missing: otherwise the variable
  // may belong to the app itself (`runtimeConfig.stripeKey`)
  for (const [key, legacy, current] of [
    [secretKey, 'NUXT_STRIPE_KEY', 'NUXT_STRIPE_SECRET_KEY'],
    [publishableKey, 'NUXT_PUBLIC_STRIPE_KEY', 'NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY'],
  ] as const) {
    if (!key && env(legacy)) {
      console.warn(formatStripeMessage('NUXT_STRIPE_E008', { [legacy]: `now ${current}` }))
    }
  }
}
