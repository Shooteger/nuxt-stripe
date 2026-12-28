import type { NuxtRequestEvent, RequestEvent } from 'nuxt/schema'
import { defineEventHandler } from 'nuxt/server'
import type { EventHandler } from 'nuxt/server'
import type { StripeRequestEvent } from '../../types'
import { handleStripeAccountSession, onboardingLink } from '../connect'
import type { StripeAccountSessionOptions, StripeOnboardingLinkOptions } from '../connect'
import { adapter } from './adapter'

export { getStripeAccountState } from '../account-state'

/**
 * Creates a link to the onboarding of a connected account.
 *
 * It does not authorise: whoever has the link can enter identity and bank details. Take `account`
 * from the record of the signed-in user, never from the request. Answer with `cache-control: no-store`
 * and never mail or log the link.
 */
export function createStripeOnboardingLink(
  event: StripeRequestEvent,
  options: StripeOnboardingLinkOptions,
): Promise<{ url: string, expiresAt: Date }> {
  return onboardingLink(adapter, event, options)
}

/** A POST route that answers with the client secret of an account session, for Connect components */
export function defineStripeAccountSession(options: StripeAccountSessionOptions<NuxtRequestEvent>): EventHandler<Promise<{ clientSecret: string }>> {
  return defineEventHandler(event =>
    handleStripeAccountSession(adapter, options as unknown as StripeAccountSessionOptions<RequestEvent>, event) as Promise<unknown> as Promise<{ clientSecret: string }>)
}
