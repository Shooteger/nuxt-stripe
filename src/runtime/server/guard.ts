import { describeModeMismatch, isWrongSecretKey } from '../utils/keys'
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
 * Throws when there is a secret in the public runtime config.
 *
 * The module refuses to build with one, but NUXT_PUBLIC_* variables are only applied by the running
 * server. The public runtime config is rendered into every HTML response, so throw instead of
 * serving a secret key (e.g. when the two env variables were swapped on the host).
 */
export function assertNoPublicSecret(config: unknown): void {
  const path = findPublicSecret((config as RuntimeConfigLike | undefined)?.public)
  if (path === undefined) return
  const source = path === 'stripe.publishableKey' ? 'NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY' : `runtimeConfig.public.${path}`
  throw new Error(`[@shooteger/nuxt-stripe] ${source} is a secret key (sk_... / rk_... / whsec_...). It would be sent to every visitor, so the server refuses to run with it. Only your publishable key (pk_...) belongs there, put the secret key in NUXT_STRIPE_SECRET_KEY.`)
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
    console.error('[@shooteger/nuxt-stripe] The configured secret key is a publishable key (pk_...) or a webhook secret (whsec_...). useServerStripe() will throw. Set NUXT_STRIPE_SECRET_KEY to your secret key (sk_... or rk_...).')
  }

  const mismatch = describeModeMismatch(secretKey, publishableKey)
  if (mismatch) console.warn(`[@shooteger/nuxt-stripe] ${mismatch}`)

  // Names used by v1 and @unlok-co/nuxt-stripe. Only when the key is missing: otherwise the variable
  // may belong to the app itself (`runtimeConfig.stripeKey`)
  for (const [key, legacy, current] of [
    [secretKey, 'NUXT_STRIPE_KEY', 'NUXT_STRIPE_SECRET_KEY'],
    [publishableKey, 'NUXT_PUBLIC_STRIPE_KEY', 'NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY'],
  ] as const) {
    if (!key && env(legacy)) {
      console.warn(`[@shooteger/nuxt-stripe] ${legacy} is set, but it is no longer read. Rename it to ${current}.`)
    }
  }
}
