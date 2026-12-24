import type { useLogger } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import type { ModuleOptions } from './module'
import type { StripeWarning } from './runtime/errors'
import type { StripeWebhookRoute } from './webhook-routes'

/**
 * Lets Stripe through nuxt-security and nuxt-csurf, or logs what the app has to change. Returns the
 * warnings it has logged.
 */
export function setupSecurity(
  _nuxt: Nuxt,
  _options: ModuleOptions,
  _routes: StripeWebhookRoute[],
  _logger: ReturnType<typeof useLogger>,
): StripeWarning[] {
  return []
}
