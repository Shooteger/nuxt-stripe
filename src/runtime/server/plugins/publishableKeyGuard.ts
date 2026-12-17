import { defineNitroPlugin, useRuntimeConfig } from 'nitropack/runtime'

/**
 * The module refuses to build with a secret key as publishable key, but
 * NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is only applied when the server starts. The public runtime
 * config is rendered into every HTML response, so stop here instead of serving a secret key
 * (e.g. when the two env variables were swapped on the host).
 */
export default defineNitroPlugin(() => {
  const publicConfig = useRuntimeConfig().public as { stripe?: { publishableKey?: unknown } } | undefined
  const key = publicConfig?.stripe?.publishableKey

  if (typeof key === 'string' && /^(?:sk|rk)_/.test(key)) {
    throw new Error('[@shooteger/nuxt-stripe] NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a secret key (sk_... / rk_...). It would be sent to every visitor, so the server does not start. Use your publishable key (pk_...) there and put the secret key in NUXT_STRIPE_SECRET_KEY.')
  }
})
