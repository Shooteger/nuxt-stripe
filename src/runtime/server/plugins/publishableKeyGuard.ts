import { defineNitroPlugin, useRuntimeConfig } from 'nitropack/runtime'
import { findSecret } from '../../utils/secretKey'

/**
 * The module refuses to build with a secret in its public config, but NUXT_PUBLIC_STRIPE_* is only
 * applied when the server starts. The public runtime config is rendered into every HTML response,
 * so stop here instead of serving a secret key (e.g. when the two env variables were swapped on
 * the host).
 */
export default defineNitroPlugin(() => {
  const publicConfig = useRuntimeConfig().public as { stripe?: unknown } | undefined
  const path = findSecret(publicConfig?.stripe)

  if (path !== undefined) {
    const source = path === 'publishableKey' ? 'NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY' : `runtimeConfig.public.stripe.${path}`
    throw new Error(`[@shooteger/nuxt-stripe] ${source} is a secret key (sk_... / rk_... / whsec_...). It would be sent to every visitor, so the server does not start. Only your publishable key (pk_...) belongs there, put the secret key in NUXT_STRIPE_SECRET_KEY.`)
  }
})
