import type { Nuxt } from '@nuxt/schema'

export interface StripeWebhookRoute {
  route: string
  file: string
  /** From the file name or the handler entry. undefined = every method */
  method: string | undefined
  /** No other handler can answer the same path, so a route rule only affects this webhook */
  exact: boolean
}

/** Finds the server routes that export a `defineStripeWebhook()` call */
export async function findWebhookRoutes(_nuxt: Nuxt): Promise<StripeWebhookRoute[]> {
  return []
}
