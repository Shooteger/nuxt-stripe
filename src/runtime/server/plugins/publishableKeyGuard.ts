import { defineNitroPlugin, useRuntimeConfig } from 'nitropack/runtime'
import { findSecret } from '../../utils/secretKey'

/**
 * The module refuses to build with a secret in its public config, but NUXT_PUBLIC_STRIPE_* is only
 * applied by the running server. The public runtime config is rendered into every HTML response,
 * so throw instead of serving a secret key (e.g. when the two env variables were swapped on the
 * host).
 */
function assertNoPublicSecret(config: unknown, consequence: string): void {
  const publicConfig = (config as { public?: { stripe?: unknown } } | undefined)?.public
  const path = findSecret(publicConfig?.stripe)
  if (path === undefined) return

  const source = path === 'publishableKey' ? 'NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY' : `runtimeConfig.public.stripe.${path}`
  throw new Error(`[@shooteger/nuxt-stripe] ${source} is a secret key (sk_... / rk_... / whsec_...). It would be sent to every visitor, so ${consequence}. Only your publishable key (pk_...) belongs there, put the secret key in NUXT_STRIPE_SECRET_KEY.`)
}

export default defineNitroPlugin((nitroApp) => {
  assertNoPublicSecret(useRuntimeConfig(), 'the server does not start')

  // Nitro applies the environment again for every request. It can differ from the one at startup:
  // Cloudflare Workers only have it during a request, and a server plugin can load it later
  nitroApp.hooks.hook('render:before', ({ event }) => {
    assertNoPublicSecret(useRuntimeConfig(event), 'the page is not rendered')
  })
})
